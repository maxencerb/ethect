import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { defineConfig } from "vite-plus";

type Node = { readonly type: string; readonly start: number; readonly end: number } & Record<
  string,
  unknown
>;

const isNode = (value: unknown): value is Node =>
  typeof value === "object" && value !== null && typeof (value as Node).type === "string";

/** What a module evaluates as it loads: not what is inside a function or a class body. */
interface AtLoad {
  /** The calls. */
  readonly calls: Array<Node>;
  /** The bases of the classes, `extends …`, when a base is more than a name. */
  readonly bases: Array<Node>;
  /** The calls and the objects, inside no other, that hold what a bundler keeps when it drops them. */
  readonly reading: Array<Node>;
}

/**
 * Whether evaluating a node runs what a bundler cannot see through: it spreads an object, or reads
 * a property of one. A property of a module, `Schema.String`, is a name like any other.
 */
const reads = (node: Node, modules: ReadonlySet<string>): boolean => {
  if (/Function|ClassBody/.test(node.type)) return false;
  if (node.type === "SpreadElement") return true;
  const object = node["object"];
  if (node.type === "MemberExpression" && isNode(object) && object.type === "Identifier") {
    if (!modules.has(object["name"] as string)) return true;
  }
  return Object.values(node)
    .flat()
    .some((each) => isNode(each) && reads(each, modules));
};

const atLoad = (
  node: Node,
  modules: ReadonlySet<string>,
  found: AtLoad = { calls: [], bases: [], reading: [] },
  inside = false,
): AtLoad => {
  if (/Function|ClassBody/.test(node.type)) return found;
  const isCall = node.type === "CallExpression" || node.type === "NewExpression";
  if (isCall) found.calls.push(node);
  // `const fields = { ...base, to }` is kept like the call it is written for, and all of `base` with it
  const isWhole = isCall || node.type === "ObjectExpression";
  if (isWhole && !inside && reads(node, modules)) found.reading.push(node);
  const base = /^Class(Declaration|Expression)$/.test(node.type) ? node["superClass"] : undefined;
  if (isNode(base) && base.type !== "Identifier") found.bases.push(base);
  for (const child of Object.values(node)) {
    // A base is evaluated inside the function that wraps it: its calls are not made at load.
    if (child === base) continue;
    for (const each of [child].flat()) {
      if (isNode(each)) atLoad(each, modules, found, inside || isWhole);
    }
  }
  return found;
};

/** The names a module gives to other modules: `import * as Hex`, and each name of `effect`. */
const modulesOf = (program: Node): ReadonlySet<string> =>
  new Set(
    (program["body"] as Array<Node>)
      .filter(({ type }) => type === "ImportDeclaration")
      .flatMap((statement) => {
        const barrel = (statement["source"] as Node)["value"] === "effect";
        return (statement["specifiers"] as Array<Node>)
          .filter(({ type }) => barrel || type === "ImportNamespaceSpecifier")
          .map((specifier) => (specifier["local"] as Node)["name"] as string);
      }),
  );

/** A text to write into a module before the character at `at`. */
interface Insert {
  readonly at: number;
  readonly text: string;
}

/**
 * Marks every call made while a module loads as pure. This package has no
 * load-time side effects: its modules only define schemas, methods and layers.
 * With the marks, a bundler drops the definitions an application does not use.
 *
 * A class's base is wrapped in a function that is called at once, and that call is marked:
 * `extends (/* @__PURE__ *\/ (() => Err.make("X", { amount: Abi.uint256 }))())`. Marked as it
 * is, the call of the base would still have its arguments evaluated, and an argument such as
 * `Abi.uint256` reads a property of an imported namespace, which a bundler keeps, and with it
 * the module it comes from. Wrapped, nothing of the base is evaluated unless the class is used.
 *
 * A call whose arguments spread an object or read a property of one is wrapped the same way:
 * `Schema.Struct({ ...base, to })` dropped would leave `({ ...base })`, and with it all of `base`.
 * So is an object that does it by itself, `const fields = { ...base, to }`.
 */
export const pureDefinitions = {
  name: "pure-definitions",
  transform(
    this: { parse(code: string, options: { lang: "ts" }): unknown },
    code: string,
    id: string,
  ) {
    // in a declaration, a call is how the build keeps a `declare module`
    if (!id.includes("/src/") || !/(?<!\.d)\.ts$/.test(id)) return null;
    const program = this.parse(code, { lang: "ts" }) as Node;
    const { calls, bases, reading } = atLoad(program, modulesOf(program));
    // A call of what a call returns, `make()(…)`, starts where that one does: one mark is for both.
    const starts = [...new Set(calls.map((call) => call.start))];
    const inserts: Array<Insert> = [
      ...starts.map((at) => ({ at, text: "/* @__PURE__ */ " })),
      // after the marks: of two texts for one place, the last is written first
      ...[...bases, ...reading].flatMap((node) => [
        { at: node.start, text: "(/* @__PURE__ */ (() => (" },
        { at: node.end, text: "))())" },
      ]),
    ];
    // From the end, so that each position is still the one the parse gave.
    return inserts
      .sort((a, b) => b.at - a.at)
      .reduce((output, { at, text }) => `${output.slice(0, at)}${text}${output.slice(at)}`, code);
  },
};

/** Where a name of the `effect` barrel comes from: its module, and the name it has there. */
interface FromEffect {
  readonly module: string;
  readonly name: string;
  /** A namespace, `export * as Schema`, or one export of a module, such as `pipe`. */
  readonly namespace: boolean;
}

/** The names of the barrel, and the modules they come from. */
interface Barrel {
  readonly names: ReadonlyMap<string, FromEffect>;
  readonly modules: ReadonlySet<string>;
}

let barrel: Barrel | undefined;

/**
 * Read from the barrel itself: `Schema` is `effect/Schema`, and `pipe`, with the few other
 * functions it re-exports, is an export of `effect/Function`. A name the barrel gains or moves
 * is followed, and one it does not have fails the build.
 */
const effectBarrel = (): Barrel => {
  if (barrel !== undefined) return barrel;
  const source = readFileSync(createRequire(import.meta.url).resolve("effect"), "utf8");
  const found = new Map<string, FromEffect>();
  for (const [, name, file] of source.matchAll(/export \* as (\w+) from "\.\/([\w/]+)\.js";/g))
    found.set(name!, { module: `effect/${file}`, name: name!, namespace: true });
  for (const [, list, file] of source.matchAll(/export \{([^}]*)\} from "\.\/([\w/]+)\.js";/g))
    for (const each of list!
      .replaceAll(/\/\*[\s\S]*?\*\//g, "")
      .split(",")
      .map((part) => part.trim())) {
      if (each === "") continue;
      const [name, exported = name] = each.split(/\s+as\s+/) as [string, string?];
      found.set(exported, { module: `effect/${file}`, name, namespace: false });
    }
  barrel = { names: found, modules: new Set([...found.values()].map((from) => from.module)) };
  return barrel;
};

const nameOf = (node: Node): string => (node["name"] ?? node["value"]) as string;

/** The Effect module a line of the output imports, when it is one the barrel re-exports. */
const effectImported = (line: string): string | undefined => {
  const module = /^import (?:.* from )?"(effect\/[\w/]+)";$/.exec(line)?.[1];
  return module !== undefined && effectBarrel().modules.has(module) ? module : undefined;
};

/**
 * Imports Effect module by module: `import { Effect, pipe, type Scope } from "effect"` of the
 * source is built as `import * as Effect from "effect/Effect"`, `import { pipe } from
 * "effect/Function"` and `import type * as Scope from "effect/Scope"`.
 *
 * esbuild makes an object of a namespace a program takes from a barrel, with every export of
 * its module in it, and keeps them all: from the barrel, an esbuild program ships most of
 * Effect, a keccak256 326 kB. From its own path, a namespace keeps the members a program reads.
 * Node also loads only the modules a path needs, not the 256 of the barrel. rolldown gives the
 * same bytes either way. The source keeps the barrel, as Effect's docs write it: the build does
 * the rest, for every module, a new one too.
 */
export const effectByModule = {
  name: "effect-by-module",
  transform(
    this: { parse(code: string, options: { lang: "ts" }): unknown },
    code: string,
    id: string,
  ) {
    // A declaration keeps the barrel: it holds types alone, which neither bundle nor load.
    if (!id.includes("/src/") || /\.d\.[cm]?ts$/.test(id) || !code.includes(`"effect"`))
      return null;
    const statements = (this.parse(code, { lang: "ts" }) as Node)["body"] as Array<Node>;
    const replaced: Array<{ readonly node: Node; readonly text: string }> = [];
    for (const statement of statements) {
      const source = statement["source"];
      if (!isNode(source) || source["value"] !== "effect") continue;
      // Only names can be taken apart: a namespace of the barrel, or a re-export, is all of it.
      if (statement.type !== "ImportDeclaration")
        throw new Error(`${id}: re-exports from "effect": import the module instead`);
      const types = statement["importKind"] === "type";
      const imports = (statement["specifiers"] as Array<Node>).map((specifier) => {
        if (specifier.type !== "ImportSpecifier")
          throw new Error(`${id}: imports "effect" whole: import names, or a module`);
        const name = nameOf(specifier["imported"] as Node);
        const local = nameOf(specifier["local"] as Node);
        const from = effectBarrel().names.get(name);
        if (from === undefined) throw new Error(`${id}: "effect" exports no ${name}`);
        const keyword = types || specifier["importKind"] === "type" ? "import type" : "import";
        if (from.namespace) return `${keyword} * as ${local} from "${from.module}";`;
        const named = from.name === local ? local : `${from.name} as ${local}`;
        return `${keyword} { ${named} } from "${from.module}";`;
      });
      replaced.push({ node: statement, text: imports.join(" ") });
    }
    // From the end, so that each position is still the one the parse gave.
    return replaced
      .reverse()
      .reduce(
        (output, { node, text }) =>
          `${output.slice(0, node.start)}${text}${output.slice(node.end)}`,
        code,
      );
  },
  // Built, a module whose names are all left unused, imported for its types, stays as
  // `import "effect/Brand"`: a dependency is taken to have effects. Effect's modules have none,
  // its package says, so the line goes. The others are put in the order of their modules: the
  // build finds them in parallel, in an order that changes from one build to the next.
  renderChunk(code: string, chunk: { readonly fileName: string }) {
    if (chunk.fileName.endsWith(".d.mts")) return null;
    const lines = code.split("\n");
    const first = lines.findIndex((line) => effectImported(line) !== undefined);
    if (first === -1) return null;
    const imports = lines
      .filter((line) => effectImported(line) !== undefined && line.includes(" from "))
      .map((line) => ({ line, key: `${effectImported(line)} ${line}` }))
      .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
      .map(({ line }) => line);
    const others = lines.filter((line) => effectImported(line) === undefined);
    return [...others.slice(0, first), ...imports, ...others.slice(first)].join("\n");
  },
};

/** What a module that only gathers others is made of: comments, and re-exports of modules or of types. */
const GATHERS = /^(export (\* (as \w+ )?|\{ \w+ \} )from ".*";|\s*(\/\*|\*|\/\/).*|)$/;
const TYPES = /^export type \{.*\} from ".*";$/;

/**
 * Writes the modules that only gather others (`export * as Eth from "./…"`)
 * as the source has them. Built, each namespace would become an object, which
 * no bundler can take apart. Left as ES namespaces, an application that calls
 * one method bundles that method and what it needs, and nothing else.
 */
export const namespaces = (gathering: ReadonlyArray<string>) => ({
  name: "namespaces",
  generateBundle(this: {
    emitFile(file: { type: "asset"; fileName: string; source: string }): void;
  }) {
    for (const module of gathering) {
      const source = readFileSync(`src/${module}.ts`, "utf8").replaceAll('.ts";', '.mjs";');
      const lines = source.split("\n");
      // Copied as it is, the module has to be JavaScript: nothing but re-exports and comments.
      const other = lines.find((line) => !GATHERS.test(line) && !TYPES.test(line));
      if (other !== undefined) throw new Error(`src/${module}.ts only gathers modules: ${other}`);
      // A type it re-exports is for the declarations alone.
      const script = lines.filter((line) => !TYPES.test(line)).join("\n");
      this.emitFile({ type: "asset", fileName: `${module}.mjs`, source: script });
      this.emitFile({ type: "asset", fileName: `${module}.d.mts`, source });
    }
  },
});

/** The modules that only gather others under a name: the entry points, and `Eth` with its `subscribe`. */
const gathering = [
  "index",
  "chains",
  "coinbase",
  "ens",
  "mnemonic",
  "op-stack",
  "rpc",
  "safe",
  "siwe",
  "testing",
  "rpc/namespaces/Eth",
];

export default defineConfig({
  pack: {
    // Every module is built to a file of its own, in the folders of `src`.
    // The entry points of the package are those `exports` opens at the root of `dist`.
    // Its other paths each open the file of one module, or of one word list: no entry of the
    // build is for them.
    entry: ["src/**/*.ts", ...gathering.map((module) => `!src/${module}.ts`)],
    unbundle: true,
    dts: { generator: "tsgo" },
    plugins: [effectByModule, pureDefinitions, namespaces(gathering)],
  },
  test: {
    // The integration tests reach a real node: they have a command of their own. `test/.pages` has the
    // files of the guides while a test runs them, test files among them.
    exclude: ["**/node_modules/**", "**/dist/**", "test/integration/**", "test/.pages/**"],
    // Several suites run side by side on one machine, each with its own anvils: under that
    // load the default 5 seconds is too short for a test, and for a hook, that is not slow alone.
    // A CI runner has two cores, where the same test takes three times as long.
    // At night a test runs hundreds of cases, for minutes.
    testTimeout: process.env["NIGHT"] ? 900_000 : process.env["CI"] ? 60_000 : 20_000,
    hookTimeout: process.env["CI"] ? 60_000 : 20_000,
    // The modules are loaded once per worker, and not once per test file: loading the library
    // and Effect again for each of two hundred files was a third of a run. So a test that
    // changes a global puts it back (`vi.unstubAllGlobals`): the next file is in the same
    // worker.
    isolate: false,
    // a test that asks another machine fails
    setupFiles: "test/harness/offline.ts",
  },
  run: {
    tasks: {
      // Against the node at `ETHECT_RPC_URL`. Never cached: the answer is the node's.
      "test:integration": { command: "vp test --config integration.config.ts", cache: false },
    },
  },
});
