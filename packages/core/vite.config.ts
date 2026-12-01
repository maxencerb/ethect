import { readFileSync } from "node:fs";
import { defineConfig } from "vite-plus";

type Node = { readonly type: string; readonly start: number; readonly end: number } & Record<
  string,
  unknown
>;

const isNode = (value: unknown): value is Node =>
  typeof value === "object" && value !== null && typeof (value as Node).type === "string";

/** The calls evaluated when a module is loaded: those not inside a function or class body. */
const callsAtLoad = (node: Node, calls: Array<Node> = []): Array<Node> => {
  if (/Function|ClassBody/.test(node.type)) return calls;
  if (node.type === "CallExpression" || node.type === "NewExpression") calls.push(node);
  for (const child of Object.values(node).flat()) if (isNode(child)) callsAtLoad(child, calls);
  return calls;
};

/**
 * Marks every call made while a module loads as pure. This package has no
 * load-time side effects: its modules only define schemas, methods and layers.
 * With the marks, a bundler drops the definitions an application does not use.
 */
export const pureDefinitions = {
  name: "pure-definitions",
  transform(
    this: { parse(code: string, options: { lang: "ts" }): unknown },
    code: string,
    id: string,
  ) {
    if (!id.includes("/src/")) return null;
    // A call of what a call returns, `make()(…)`, starts where that one does: one mark is for both.
    const calls = callsAtLoad(this.parse(code, { lang: "ts" }) as Node);
    const starts = [...new Set(calls.map((call) => call.start))].sort((a, b) => b - a);
    return starts.reduce(
      (output, start) => `${output.slice(0, start)}/* @__PURE__ */ ${output.slice(start)}`,
      code,
    );
  },
};

/** The modules that only gather others under a name: the four entry points, and `Eth` with its `subscribe`. */
const gathering = ["index", "ens", "rpc", "testing", "rpc/namespaces/Eth"];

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
