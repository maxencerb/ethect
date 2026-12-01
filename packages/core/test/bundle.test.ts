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

  it("a program ships the standard contracts it imports, and no other", async () => {
    // a function that only one of them declares, as its definition names it
    const only = {
      Erc20: `"allowance"`,
      Erc721: `"tokenOfOwnerByIndex"`,
      Erc1155: `"safeBatchTransferFrom"`,
      Erc4626: `"previewRedeem"`,
    };
    const using = (name: string) =>
      bundled(`import { ${name} } from ${entry("index")}; console.log(${name}.at);`);
    const holds = (code: string) =>
      Object.entries(only).flatMap(([name, definition]) =>
        code.includes(definition) ? [name] : [],
      );
    // a contract made by hand, and one parsed: none of the four
    const none = await bundled(
      `import { Abi, Contract, Fn } from ${entry("index")};
       const balanceOf = Fn.view()("balanceOf", { inputs: [Abi.address], output: Abi.uint256 });
       console.log(Contract.make({ balanceOf }).extend(Abi.parse(["error Paused()"])));`,
    );
    assert.deepStrictEqual(holds(none), []);
    assert.deepStrictEqual(holds(await using("Erc20")), ["Erc20"]);
    assert.deepStrictEqual(holds(await using("Erc721")), ["Erc721"]);
    assert.deepStrictEqual(holds(await using("Erc1155")), ["Erc1155"]);
    // a vault is its share token: ERC-4626 holds the functions of ERC-20
    assert.deepStrictEqual(holds(await using("Erc4626")), ["Erc20", "Erc4626"]);
  });

  it("a program ships the reader of signatures when it parses signatures, and only then", async () => {
    // a message of the reader of signatures
    const reader = "A struct has one member or more";
    const made = `Contract.make({ pause: Fn.nonpayable()("pause", { inputs: [] }) })`;
    const without = [
      // the calls and the events of a token and of a vault
      `import { Erc20, Erc4626 } from ${entry("index")};
       console.log(Erc20.at, Erc4626.at, Erc20.ev.Transfer, Erc4626.fn.deposit);`,
      // a built-in contract extended with one made by hand
      `import { Contract, Erc20, Fn } from ${entry("index")}; console.log(Erc20.extend(${made}));`,
      // a contract extended with a built-in one: its module is passed whole, `extend` and all
      `import { Contract, Erc721, Fn } from ${entry("index")}; console.log(${made}.extend(Erc721));`,
      // a built-in contract extended with another
      `import { Erc1155, Erc4626 } from ${entry("index")}; console.log(Erc4626.extend(Erc1155));`,
    ];
    for (const program of without) assert.notInclude(await bundled(program), reader);
    // signatures are parsed in the open: the program that writes some names `Abi.parse`
    const parsing = await bundled(
      `import { Abi, Erc20 } from ${entry("index")};
       console.log(Erc20.extend(Abi.parse(["error Paused()"])));`,
    );
    assert.include(parsing, reader);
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
