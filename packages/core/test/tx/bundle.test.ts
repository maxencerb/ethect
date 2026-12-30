import { assert, describe, it } from "@effect/vitest";
import { bundled, bundling, entry } from "../harness/bundled.ts";

describe("bundle: tx", bundling, () => {
  it("a program that sends ships the Schemas of its failures when it names one, and only then", async () => {
    const sending = (more: string) =>
      bundled(`import { Effect } from "effect"; import { Tx } from ${entry("index")};
        console.log(Tx.send({}), ${more});`);
    // what a failure nobody can say for sure is written with
    const schemas = 'inconclusive", "unanswered';
    assert.notInclude(await sending("0"), schemas);
    assert.include(await sending("Tx.Reverted.schema([])"), schemas);
  });

  it("an estimate refuses what a signer refuses, and ships no encoder for it", async () => {
    const page = await bundled(
      `import { Signer, Tx } from ${entry("index")}; console.log(Tx.send, Tx.estimate, Signer.wallet);`,
    );
    // which fields go together, and not whether a number fits its field, which the encoder says
    assert.include(page, "is not a field of a transaction of type");
    assert.notInclude(page, "is not an unsigned integer its field can hold");
  });
});
