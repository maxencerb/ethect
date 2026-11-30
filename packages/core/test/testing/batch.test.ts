import { assert, describe, it } from "@effect/vitest";
import type { Address } from "../../src/index.ts";
import * as Batch from "../../src/testing/batch.ts";
import * as Fixture from "../fixtures/contracts/Batch.ts";

const account = `0x${"a1".repeat(20)}` as Address.Address;
const target = `0x${"b0".repeat(20)}` as Address.Address;

describe("the batch of the testing kit", () => {
  it("ships the code its source compiles to", () => {
    assert.strictEqual(Batch.code, Fixture.runtime);
  });

  it("packs calls as the contract reads them: target, value, length, data", () => {
    const request = Batch.request(account, [
      { to: target, value: 5n, data: "0xdeadbeef" },
      { to: account, value: 0n, data: "0x" },
    ]);
    assert.deepStrictEqual(request, {
      from: account,
      to: account,
      data: `0x${[
        "b0".repeat(20),
        "05".padStart(64, "0"),
        "00000004",
        "deadbeef",
        "a1".repeat(20),
        "".padStart(64, "0"),
        "00000000",
      ].join("")}`,
    });
  });

  it("reads which call failed, and what with, from what a batch reverts with", () => {
    const index = `0x${"02".padStart(64, "0")}` as const;
    assert.deepStrictEqual(Batch.failure(`${index}deadbeef`), { call: 2, data: "0xdeadbeef" });
    assert.deepStrictEqual(Batch.failure(index), { call: 2, data: "0x" });
    // not a batch's revert: out of gas, or a node that gives no data
    assert.deepStrictEqual(Batch.failure("0xdeadbeef"), { call: 0, data: "0xdeadbeef" });
    assert.deepStrictEqual(Batch.failure(undefined), { call: 0, data: undefined });
  });

  it("finds the first capability that has to be there", () => {
    assert.isUndefined(Batch.required(undefined, {}, { paymaster: { optional: true } }));
    assert.strictEqual(
      Batch.required({ paymaster: { optional: true } }, { flow: {}, other: { optional: false } }),
      "flow",
    );
  });
});
