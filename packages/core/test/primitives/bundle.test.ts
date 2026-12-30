import { assert, describe, it } from "@effect/vitest";
import { bundled, bundling, entry } from "../harness/bundled.ts";

describe("bundle: primitives", bundling, () => {
  it("a program ships the Schema of an amount when it names it, and only then", async () => {
    const using = (use: string) =>
      bundled(`import { Amount } from ${entry("index")}; console.log(${use});`);
    const parsing = await using(`Amount.parse("1.5", 6), Amount.format(1n, 6, { digits: 2 })`);
    assert.include(parsing, "TooManyDecimals");
    assert.notInclude(parsing, "effect/Schema");
    assert.include(await using("Amount.schema(6)"), "effect/Schema");
  });
});
