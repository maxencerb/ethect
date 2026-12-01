import { assert, describe, it } from "@effect/vitest";
import { fileURLToPath } from "node:url";
import { build } from "vite-plus";
import { pureDefinitions } from "../vite.config.ts";

/** An entry point of the package, as a program imports it. */
const entry = (name: string) =>
  JSON.stringify(fileURLToPath(new URL(`../src/${name}.ts`, import.meta.url)));

const entries = ["index", "ens", "rpc", "testing"].map(entry);

/**
 * What a bundler keeps of a program: the sources go through the marks the build puts on what
 * a module defines as it loads, so this is what an application gets of the built package.
 */
const bundled = async (program: string): Promise<string> => {
  const result = await build({
    configFile: false,
    logLevel: "silent",
    plugins: [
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
        // Effect and the hashes are not bundled, and are taken for what their packages say
        // they are: without effects of their own when a program imports them.
        external: [/^effect/, /^@noble/],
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
    const forEffects = entries.map((from) => `import ${from};`).join("\n");
    const unused = entries.map((from, index) => `import * as Entry${index} from ${from};`);
    assert.strictEqual(await bundled(forEffects), "");
    assert.strictEqual(await bundled(unused.join("\n")), "");
  });

  it("an application ships what it uses, and nothing a module defines beside it", async () => {
    const code = await bundled(
      `import { Address } from ${entry("index")}; console.log(Address.zero);`,
    );
    assert.include(code, `"0x0000000000000000000000000000000000000000"`);
    // not one schema, error class or service of the library, so nothing of Effect either
    assert.notInclude(code, "effect");
    assert.isBelow(code.length, 300);
  });

  it("a program that asks who signed ships no validator, and none of the reads", async () => {
    // the bytes ERC-6492 ends a wrapped signature with, which the validator's code holds
    const validator = "6492649264926492";
    const recovering = await bundled(
      `import { Signature } from ${entry("index")}; console.log(Signature.recoverMessage);`,
    );
    assert.notInclude(recovering, validator);
    assert.notInclude(recovering, "eth_call");
    const verifying = await bundled(
      `import { Signature } from ${entry("index")}; console.log(Signature.verifyMessage);`,
    );
    assert.include(verifying, validator);
    assert.include(verifying, "eth_call");
  });
});
