import { assert, describe, it } from "@effect/vitest";
import { bundled, bundling, entry } from "../harness/bundled.ts";

describe("bundle: standards", bundling, () => {
  it("a program ships the standard contracts it imports, and no other", async () => {
    // a function that only one of them declares, as its definition names it. ERC-6909 has each of
    // ERC-20: there it is how the symbol of MKR is read
    const only = {
      Erc20: "No text in 32 bytes",
      Erc721: `"tokenOfOwnerByIndex"`,
      Erc1155: `"safeBatchTransferFrom"`,
      Erc6909: `"setOperator"`,
      Erc4626: `"previewRedeem"`,
    };
    const using = (name: string) =>
      bundled(`import { ${name} } from ${entry("index")}; console.log(${name});`);
    const holds = (code: string) =>
      Object.entries(only).flatMap(([name, definition]) =>
        code.includes(definition) ? [name] : [],
      );
    // a contract made by hand, and one parsed: none of the five
    const none = await bundled(
      `import { Abi, Contract, Fn } from ${entry("index")};
       const balanceOf = Fn.view("balanceOf", { inputs: [Abi.address], outputs: Abi.uint256 });
       console.log(Contract.extend(Contract.make({ balanceOf }), Abi.parse(["error Paused()"])));`,
    );
    assert.deepStrictEqual(holds(none), []);
    // a standard's module is of definitions: a program that imports one of them ships it, not
    // its siblings
    const one = await bundled(
      `import { transfer } from ${entry("standards/Erc20")}; console.log(transfer("0x", 1n).at("0x"));`,
    );
    assert.include(one, `"transfer"`);
    assert.deepStrictEqual(holds(one), []);
    // the contract is one value: a program that names it ships its functions, whichever it calls
    const named = await bundled(
      `import { Erc20 } from ${entry("index")}; console.log(Erc20("0x").transfer("0x", 1n));`,
    );
    assert.include(named, `"transfer"`);
    assert.deepStrictEqual(holds(named), ["Erc20"]);
    assert.deepStrictEqual(holds(await using("Erc20")), ["Erc20"]);
    assert.deepStrictEqual(holds(await using("Erc721")), ["Erc721"]);
    assert.deepStrictEqual(holds(await using("Erc1155")), ["Erc1155"]);
    assert.deepStrictEqual(holds(await using("Erc6909")), ["Erc6909"]);
    // a vault is its share token: ERC-4626 holds the functions of ERC-20
    assert.deepStrictEqual(holds(await using("Erc4626")), ["Erc20", "Erc4626"]);
    assert.deepStrictEqual(holds(await using("TypedData")), []);
    // the check of ERC-165 is no contract: it ships none, and nobody else ships it
    const asking = "6040608a606039";
    const check = await using("Erc165");
    assert.include(check, asking);
    assert.deepStrictEqual(holds(check), []);
    assert.notInclude(await using("Erc721"), asking);
  });
});
