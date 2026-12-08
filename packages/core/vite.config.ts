import { readFileSync } from "node:fs";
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
}

const atLoad = (node: Node, found: AtLoad = { calls: [], bases: [] }): AtLoad => {
  if (/Function|ClassBody/.test(node.type)) return found;
  if (node.type === "CallExpression" || node.type === "NewExpression") found.calls.push(node);
  const base = /^Class(Declaration|Expression)$/.test(node.type) ? node["superClass"] : undefined;
  if (isNode(base) && base.type !== "Identifier") found.bases.push(base);
  for (const child of Object.values(node)) {
    // A base is evaluated inside the function that wraps it: its calls are not made at load.
    if (child === base) continue;
    for (const each of [child].flat()) if (isNode(each)) atLoad(each, found);
  }
  return found;
};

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
 * `extends (/* @__PURE__ *\/ (() => Schema.TaggedError<X>()("X", { … }))())`. Marked as it is,
 * the call of the base would still have its arguments evaluated, and an argument such as
 * `Schema.String` reads a property of an imported namespace, which a bundler keeps, and with it
 * the module it comes from. Wrapped, nothing of the base is evaluated unless the class is used.
 */
export const pureDefinitions = {
  name: "pure-definitions",
  transform(
    this: { parse(code: string, options: { lang: "ts" }): unknown },
    code: string,
    id: string,
  ) {
    if (!id.includes("/src/")) return null;
    const { calls, bases } = atLoad(this.parse(code, { lang: "ts" }) as Node);
    // A call of what a call returns, `make()(…)`, starts where that one does: one mark is for both.
    const starts = [...new Set(calls.map((call) => call.start))];
    const inserts: Array<Insert> = [
      ...starts.map((at) => ({ at, text: "/* @__PURE__ */ " })),
      ...bases.flatMap((base) => [
        { at: base.start, text: "(/* @__PURE__ */ (() => " },
        { at: base.end, text: ")())" },
      ]),
    ];
    // From the end, so that each position is still the one the parse gave.
    return inserts
      .sort((a, b) => b.at - a.at)
      .reduce((output, { at, text }) => `${output.slice(0, at)}${text}${output.slice(at)}`, code);
  },
};

/** The modules that only gather others under a name: the five entry points, and `Eth` with its `subscribe`. */
const gathering = ["index", "chains", "ens", "rpc", "testing", "rpc/namespaces/Eth"];

/** What such a module is made of: comments, and re-exports of modules or of types. */
const GATHERS = /^(export \* (as \w+ )?from ".*";|\s*(\/\*|\*|\/\/).*|)$/;
const TYPES = /^export type \{.*\} from ".*";$/;

/**
 * Writes the modules that only gather others (`export * as Eth from "./…"`)
 * as the source has them. Built, each namespace would become an object, which
 * no bundler can take apart. Left as ES namespaces, an application that calls
 * one method bundles that method and what it needs, and nothing else.
 */
const namespaces = {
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
};

export default defineConfig({
  pack: {
    // Every module is built to a file of its own, in the folders of `src`.
    // The entry points of the package are the four `exports` opens at the root of `dist`.
    // Its other paths each open the file of one module: no entry of the build is for them.
    entry: ["src/**/*.ts", ...gathering.map((module) => `!src/${module}.ts`)],
    unbundle: true,
    dts: { generator: "tsgo" },
    plugins: [pureDefinitions, namespaces],
  },
  test: {
    // The integration tests reach a real node: they have a command of their own.
    exclude: ["**/node_modules/**", "**/dist/**", "test/integration/**"],
    // Several suites run side by side on one machine, each with its own anvils: under that
    // load the default 5 seconds is too short for a test, and for a hook, that is not slow alone.
    // A CI runner has two cores, where the same test takes three times as long.
    testTimeout: process.env["CI"] ? 60_000 : 20_000,
    hookTimeout: process.env["CI"] ? 60_000 : 20_000,
    // The modules are loaded once per worker, and not once per test file: loading the library
    // and Effect again for each of two hundred files was a third of a run. So a test that
    // changes a global puts it back (`vi.unstubAllGlobals`): the next file is in the same
    // worker.
    isolate: false,
  },
  run: {
    tasks: {
      // Against the node at `ETHECT_RPC_URL`. Never cached: the answer is the node's.
      "test:integration": { command: "vp test --config integration.config.ts", cache: false },
    },
  },
});
