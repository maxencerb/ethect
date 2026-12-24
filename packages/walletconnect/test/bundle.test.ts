import { assert, describe, it } from "@effect/vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "vite-plus";
import { effectByModule, pureDefinitions } from "../../core/vite.config.ts";

/** An entry point of the package, as a program imports it. */
const entry = (name: string) =>
  JSON.stringify(fileURLToPath(new URL(`../src/${name}.ts`, import.meta.url)));

/** What a bundler keeps of a program, Effect, the core and the hashes left out. */
const bundled = async (program: string): Promise<string> => {
  const result = await build({
    configFile: false,
    logLevel: "silent",
    plugins: [
      effectByModule,
      pureDefinitions,
      {
        name: "program",
        resolveId: (id) => (id === "program" ? "\0program" : null),
        load: (id) => (id === "\0program" ? program : null),
      },
    ],
    build: {
      write: false,
      minify: false,
      modulePreload: false,
      rollupOptions: {
        input: "program",
        external: [/^effect/, /^@noble/, /^@ethect\/core/],
        treeshake: { moduleSideEffects: "no-external" },
      },
    },
  });
  return [result]
    .flat()
    .flatMap((built) => ("output" in built ? built.output : []))
    .map((chunk) => ("code" in chunk ? chunk.code : ""))
    .join("");
};

// A bundler runs in each test: it is given time, since the whole suite runs beside it.
describe("bundle", { timeout: 60_000 }, () => {
  it("an application that imports nothing ships zero bytes", async () => {
    const entries = ["index", "relay"].map(entry);
    assert.strictEqual(await bundled(entries.map((from) => `import ${from};`).join("\n")), "");
    const unused = entries.map((from, index) => `import * as Entry${index} from ${from};`);
    assert.strictEqual(await bundled(unused.join("\n")), "");
  });

  it("an application ships what it uses", async () => {
    const link = await bundled(
      `import { WalletConnect } from ${entry("index")}; console.log(WalletConnect.link);`,
    );
    assert.include(link, "encodeURIComponent");
    assert.notInclude(link, "import");
    // the comment above it is longer than the function
    assert.isBelow(link.length, 600);
    // the relay in this process has no socket, no key and no token in it
    const memory = await bundled(
      `import { Relay } from ${entry("relay")}; console.log(Relay.memory);`,
    );
    assert.notInclude(memory, "@noble");
    assert.notInclude(memory, "WebSocket");
    // another relay than Reown's, for one tab, has neither its address nor what shares a socket
    const other = await bundled(
      `import { Relay } from ${entry("relay")}; console.log(Relay.webSocket);`,
    );
    assert.notInclude(other, "relay.walletconnect.org");
    assert.notInclude(other, "BroadcastChannel");
  });

  it("the cipher is imported by one module", async () => {
    const code = await bundled(
      `import { WalletConnect } from ${entry("index")}; console.log(WalletConnect.layer);`,
    );
    assert.strictEqual(code.match(/@noble\/ciphers/g)?.length, 1);
    // each module of the core by its own path: the whole of it is not loaded for a signer
    assert.notMatch(code, /from "@ethect\/core"/);
  });

  it("each path of `exports` opens a module that `src` has", () => {
    const { exports } = JSON.parse(
      readFileSync(new URL("../package.json", import.meta.url), "utf8"),
    ) as { readonly exports: Record<string, string> };
    for (const file of Object.values(exports)) {
      if (!file.startsWith("./dist/")) continue;
      const source = file.replace("./dist/", "../src/").replace(".mjs", ".ts");
      assert.isNotEmpty(readFileSync(new URL(source, import.meta.url), "utf8"));
    }
    assert.deepStrictEqual(Object.keys(exports), [
      ".",
      "./relay",
      "./WalletConnect",
      "./relay/Relay",
      "./package.json",
    ]);
  });
});
