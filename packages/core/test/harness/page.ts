/**
 * The programs of a documentation page, run as the page has them.
 *
 * A fence titled with a file name is a file: it is written beside the others of its page, in a
 * folder of this process that is removed after, and imported. What it imports from `@ethect/core` is
 * the source of the library. So is what it imports from `@ethect/walletconnect` and `@ethect/ui`: the
 * tests of each package run its pages, and there it shares one source of the core with them. The
 * artifact of a contract, that the compiler of the reader writes in `out/`, is one the test gives. The
 * anvil of the reader, at port 8545, is the one the test names in its `chains`. Nothing else changes in
 * it: what a page only declares, `declare const`, is a global that the test gives.
 */
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { vi } from "@effect/vitest";
import { ConfigProvider, Effect, type Scope } from "effect";
import { AnvilNode } from "../../src/testing.ts";

// In two steps: in a test that has a `window`, Vite makes of the usual one step an address of its server.
const here = import.meta.url;
const test = new URL("../", here);
const pages = new URL("../../../apps/docs/src/content/docs/", test);

/** The fences of a page that are titled with the name of a file, by that name. */
export const filesOf = async (page: string) => {
  const source = await readFile(new URL(`${page}.mdx`, pages), "utf8");
  const files = new Map<string, string>();
  for (const [, name, code] of source.matchAll(/^```\w+ title="([\w.-]+)".*\n([\s\S]*?)^```$/gm)) {
    // a page shows a file again with a variation: the file is the first one, as for its reader
    if (!files.has(name!)) files.set(name!, code!);
  }
  return files;
};

/** The source of the other packages, from the folder of a page. */
const packages = "../../../../";

/**
 * What the files `names` of a page export, all of them together, for as long as the scope. A file
 * of another page is `<page>/<file>`, such as `guides/wallet-selection/ethect.tsx`.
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
    const files = names.map((path) => {
      const at = path.lastIndexOf("/");
      return { of: at < 0 ? page : path.slice(0, at), name: path.slice(at + 1) };
    });
    // `./ethect` is `./ethect.tsx` when that is the file
    const siblings = new Map(files.map(({ name }) => [name.replace(/\.tsx?$/, ""), name]));
    // Never the folder of another file of this process: a module is loaded once per path, and Vite
    // gives again the code it read there.
    const folder = new URL(`.pages/${randomUUID()}/`, test);
    yield* Effect.acquireRelease(
      Effect.promise(() => mkdir(folder, { recursive: true })),
      () => Effect.promise(() => rm(folder, { recursive: true })),
    );
    const write = (name: string, code: string) => writeFile(new URL(name, folder), code);
    yield* Effect.promise(() => write("chains.ts", chains));
    for (const [name, object] of Object.entries(artifacts)) {
      yield* Effect.promise(() => write(`${name}.json`, JSON.stringify({ bytecode: { object } })));
    }
    for (const { of, name } of files) {
      const code = (yield* Effect.promise(() => filesOf(of))).get(name);
      if (code === undefined) return yield* Effect.die(new Error(`${of} shows no ${name}`));
      const here = edit(code)
        .replaceAll(/Transport\.http\(\s*"http:\/\/127\.0\.0\.1:8545",?\s*\)/g, "Transport.http()")
        .replaceAll(`"@ethect/core/chains"`, `"./chains.ts"`)
        .replaceAll(`"@ethect/core"`, `"../../../src/index.ts"`)
        .replaceAll(/"@ethect\/core\/([\w-]+)"/g, `"../../../src/$1.ts"`)
        .replaceAll(
          /"@ethect\/(walletconnect|ui)(?:\/([\w-]+))?"/g,
          (_, name, entry = "index") => `"${packages}${name}/src/${entry}.ts"`,
        )
        .replaceAll(/from "\.\.\/out\/\w+\.sol\/(\w+\.json)"/g, `from "./$1"`)
        .replaceAll(
          // a file for Node names its extension: `./pay.ts`
          /from "\.\/([\w-]+)(?:\.tsx?)?"/g,
          (_, name: string) => `from "./${siblings.get(name) ?? `${name}.ts`}"`,
        );
      yield* Effect.promise(() => write(name, here));
    }
    // One after the other. Asked for two files at once, Vitest can run a file that both import twice:
    // `ethect.tsx` then has two runtimes, and a component listens to a connection nobody uses.
    const exported = {};
    for (const { name } of files) {
      Object.assign(exported, yield* Effect.promise(() => import(new URL(name, folder).href)));
    }
    return exported as Exports;
  });

/**
 * The variables that a program reads with `Config`, for as long as the scope. Effect reads
 * `process.env` once per process, which test files share: what a test sets there may come too late.
 */
export const environment = Effect.fnUntraced(function* (
  variables: Readonly<Record<string, string>>,
) {
  const provider = yield* ConfigProvider.ConfigProvider;
  const { load, mapInput } = ConfigProvider.fromUnknown(variables);
  yield* Effect.acquireRelease(
    Effect.sync(() => [
      vi.spyOn(provider, "load").mockImplementation(load),
      // one made of it, as `ConfigProvider.nested` makes, reads the same
      vi.spyOn(provider, "mapInput").mockImplementation(mapInput),
    ]),
    (given) => Effect.sync(() => given.forEach((spy) => spy.mockRestore())),
  );
});

/** The key the pages give in their commands: the first of anvil. */
const KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";

/** The chains a page imports, all of them the anvil at `url`. */
export const local = (url: string) => `
  import { Chain } from "../../../src/index.ts";
  export const anvil = Chain.make({
    id: 31337,
    name: "Anvil",
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    rpc: { http: ["${url}"] },
    blockTime: "10 millis",
  });
  export const mainnet = anvil;`;

/**
 * What the files `names` of a page print, run whole as `node` runs them: they answer as they load.
 * Every chain they import is the anvil of the test, `RPC_URL` is its URL, and `PRIVATE_KEY` is the
 * key of its first account. `edit` writes what the page leaves to its reader, such as who is paid.
 */
export const printed = (
  page: string,
  names: ReadonlyArray<string>,
  edit?: (code: string) => string,
) =>
  Effect.gen(function* () {
    const { httpUrl } = yield* AnvilNode.AnvilNode;
    const lines: Array<unknown> = [];
    yield* environment({ PRIVATE_KEY: KEY, RPC_URL: httpUrl });
    const log = vi.spyOn(console, "log").mockImplementation((line) => void lines.push(line));
    yield* programs(page, names, local(httpUrl), {}, edit).pipe(
      Effect.ensuring(Effect.sync(() => log.mockRestore())),
    );
    return lines;
  }).pipe(Effect.scoped);
