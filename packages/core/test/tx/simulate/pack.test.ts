import { assert, describe, it } from "@effect/vitest";
import { Schema } from "effect";
import { type Address, Hex } from "../../../src/index.ts";
import { pack, unpack, unpackAll, type Unpacked } from "../../../src/tx/simulate/pack.ts";

const sender = `0x${"a1".repeat(20)}` as Address.Address;
const target = `0x${"b0".repeat(20)}` as Address.Address;

const digits = (value: bigint | number, bytes: number) =>
  value.toString(16).padStart(bytes * 2, "0");

/** One outcome as the executor writes it: success, gas used, length, data. */
const written = ({ success, gasUsed, data }: Unpacked): string =>
  `${success ? "01" : "00"}${digits(gasUsed, 8)}${digits(Hex.size(data), 4)}${data.slice(2)}`;

const bytes = (...outcomes: ReadonlyArray<Unpacked>): Hex.Hex =>
  `0x${outcomes.map(written).join("")}`;

const returned: Unpacked = { success: true, gasUsed: 21_000n, data: "0x1234" };
const nothing: Unpacked = { success: true, gasUsed: 0n, data: "0x" };
const failed: Unpacked = { success: false, gasUsed: 2n ** 64n - 1n, data: "0xdeadbeef" };

describe("what the executor reads and writes", () => {
  it("packs each call as its target, its value, the length of its data, and its data", () => {
    const calls = [
      { to: target, value: 5n, data: "0xdeadbeef" },
      { to: sender, value: 2n ** 256n - 1n, data: "0x" },
    ] as const;
    assert.strictEqual(
      pack(calls),
      `0x${[
        "b0".repeat(20),
        "05".padStart(64, "0"),
        "00000004",
        "deadbeef",
        "a1".repeat(20),
        "ff".repeat(32),
        "00000000",
      ].join("")}`,
    );
    assert.strictEqual(pack([]), "0x");
  });

  it("reads an outcome per call: whether it succeeded, the gas it used, what it returned", () => {
    assert.deepStrictEqual(unpack(bytes(returned, nothing), 2), [returned, nothing]);
    assert.deepStrictEqual(unpack("0x", 0), []);
  });

  it("reads fewer outcomes than calls when the last one failed", () => {
    assert.deepStrictEqual(unpack(bytes(returned, failed), 5), [returned, failed]);
    assert.deepStrictEqual(unpack(bytes(failed), 1), [failed]);
  });

  it("refuses bytes the executor does not return for these calls", () => {
    const refusedOnes: ReadonlyArray<readonly [why: string, data: Hex.Hex, count: number]> = [
      ["nothing came back for a call", "0x", 1],
      ["an outcome is missing and none failed", bytes(returned), 2],
      ["there are more outcomes than calls", bytes(returned, returned), 1],
      ["an outcome follows a failure", bytes(failed, returned), 2],
      ["the head is cut short", `0x${written(returned).slice(0, 24)}`, 1],
      ["the data is cut short", `0x${written(returned).slice(0, -2)}`, 1],
      ["bytes follow the last outcome", `${bytes(returned)}00`, 1],
      ["the flag is neither 0 nor 1", `0x02${written(returned).slice(2)}`, 1],
      // what an account answers when it kept its own code: one word, as a view returns
      ["it is one word", `0x${"01".padStart(64, "0")}`, 1],
    ];
    for (const [why, data, count] of refusedOnes) assert.isUndefined(unpack(data, count), why);
  });

  it("reads every outcome of the reader, also those that follow a failure", () => {
    const all = [failed, returned, failed, nothing];
    assert.deepStrictEqual(unpackAll(bytes(...all)), all);
    assert.deepStrictEqual(unpackAll("0x"), []);
    assert.isUndefined(unpackAll(`0x${"01".padStart(64, "0")}`));
  });

  const Outcome = Schema.Struct({
    success: Schema.Boolean,
    gasUsed: Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 0n, maximum: 2n ** 64n - 1n })),
    data: Hex.schema.check(Schema.makeFilter((hex) => hex.length % 2 === 0)),
  });

  it.prop("reads back what was written, whatever it is", [Schema.Array(Outcome)], ([all]) => {
    // nothing follows a failure: the outcomes stop at the first one
    const failure = all.findIndex(({ success }) => !success);
    const outcomes = failure === -1 ? all : all.slice(0, failure + 1);
    assert.deepStrictEqual(unpack(bytes(...outcomes), all.length), outcomes);
  });
});
