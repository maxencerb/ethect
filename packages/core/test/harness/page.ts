/**
 * The programs of a documentation page, run as the page has them.
 *
 * A fence titled with a file name is a file: it is written beside the others of its page, in a
 * folder of this process that is removed after, and imported. What it imports from
 * `@ethect/core` is the source of the library, and the artifact of a contract, that the compiler
 * of the reader writes in `out/`, is one the test gives. Nothing else changes in it: what a page
 * only declares, `declare const`, is a global that the test gives.
 */
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { Effect, type Scope } from "effect";

const test = new URL("../", import.meta.url);
const pages = new URL("../../../apps/docs/src/content/docs/", test);

/** The fences of a page that are titled with the name of a file, by that name. */
export const filesOf = async (page: string) => {
  const source = await readFile(new URL(`${page}.mdx`, pages), "utf8");
  const fences = source.matchAll(/^```\w+ title="([\w.-]+)".*\n([\s\S]*?)^```$/gm);
  return new Map(Array.from(fences, ([, name, code]) => [name!, code!]));
};

/** How many times a page was written here: a module is loaded once per path. */
let written = 0;

/**
 * What the files `names` of a page export, all of them together, for as long as the scope.
 * `chains` is the module of the chains they import, and `artifacts` the creation bytecode of each
 * contract they deploy, by its name. `edit` is what a test changes in the code: how often a page asks,
 * when a test cannot wait for it.
 */
export const programs = <Exports>(
  page: string,
  names: ReadonlyArray<string>,
  chains = `export * from "../../../src/chains.ts";`,
  artifacts: Readonly<Record<string, string>> = {},
  edit: (code: string) => string = (code) => code,
): Effect.Effect<Exports, never, Scope.Scope> =>
  Effect.gen(function* () {
    const files = yield* Effect.promise(() => filesOf(page));
    const folder = new URL(`.pages/${process.pid}-${written++}/`, test);
    yield* Effect.acquireRelease(
      Effect.promise(() => mkdir(folder, { recursive: true })),
      () => Effect.promise(() => rm(folder, { recursive: true })),
    );
    const write = (name: string, code: string) => writeFile(new URL(name, folder), code);
    yield* Effect.promise(() => write("chains.ts", chains));
    for (const [name, object] of Object.entries(artifacts)) {
      yield* Effect.promise(() => write(`${name}.json`, JSON.stringify({ bytecode: { object } })));
    }
    for (const name of names) {
      const code = files.get(name);
      if (code === undefined) return yield* Effect.die(new Error(`${page} shows no ${name}`));
      const here = edit(code)
        .replaceAll(`"@ethect/core/chains"`, `"./chains.ts"`)
        .replaceAll(`"@ethect/core"`, `"../../../src/index.ts"`)
        .replaceAll(/"@ethect\/core\/([\w-]+)"/g, `"../../../src/$1.ts"`)
        .replaceAll(/from "\.\.\/out\/\w+\.sol\/(\w+\.json)"/g, `from "./$1"`)
        .replaceAll(/from "\.\/([\w-]+)"/g, (_, name: string) =>
          files.has(`${name}.tsx`) ? `from "./${name}.tsx"` : `from "./${name}.ts"`,
        );
      yield* Effect.promise(() => write(name, here));
    }
    const modules = yield* Effect.promise(() =>
      Promise.all(names.map((name) => import(new URL(name, folder).href))),
    );
    return Object.assign({}, ...modules) as Exports;
  });
