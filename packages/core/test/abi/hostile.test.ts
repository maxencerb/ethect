import { assert, describe, it } from "@effect/vitest";
import { Effect, Result, Schema } from "effect";
import * as viem from "viem";
import { Abi, type Hex } from "../../src/index.ts";
import { typeAndValue } from "./generated.ts";

const WORD = 64;
const word = (value: bigint) => BigInt.asUintN(256, value).toString(16).padStart(WORD, "0");

/** A word that lies, given the words of the data: an offset, a length, or a value out of range. */
const Lie = Schema.Struct({
  at: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1000 })),
  how: Schema.Literals(["offset", "unaligned", "ones", "zeros", "huge", "back", "copy"]),
  by: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 40 })),
});

const lied = (data: string, { at, how, by }: typeof Lie.Type): string => {
  const words = data.length / WORD;
  const start = (at % words) * WORD;
  const other = (by % words) * WORD;
  const lie = {
    offset: word(BigInt((by % (words + 3)) * 32)),
    unaligned: word(BigInt(by * 7)),
    ones: "f".repeat(WORD),
    zeros: "0".repeat(WORD),
    huge: word(2n ** 32n + BigInt(by)),
    back: word(-32n * BigInt(by)),
    copy: data.slice(other, other + WORD),
  }[how];
  return `${data.slice(0, start)}${lie}${data.slice(start + WORD)}`;
};

/** Values with every address in lowercase: viem gives them in EIP-55. */
const lowercased = (value: unknown): unknown => {
  if (typeof value === "string") return viem.isAddress(value) ? value.toLowerCase() : value;
  if (Array.isArray(value)) return value.map(lowercased);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([name, each]) => [name, lowercased(each)]));
};

describe("bytes that were tampered with", () => {
  it.prop(
    "are read as viem reads them, or refused with an AbiError",
    [typeAndValue, Schema.Array(Lie).check(Schema.isBetweenLength(1, 3)), Schema.Boolean],
    ([{ type, parameter, value }, lies, cut]) => {
      const written = Result.getOrThrow(Abi.encodeResult(type, value)).slice(2);
      const tampered = lies.reduce(lied, written);
      const data: Hex.Hex = `0x${cut ? tampered.slice(0, -WORD) : tampered}`;
      // a defect would be thrown here
      const read = Effect.runSync(Effect.result(Abi.decode(type, data)));
      if (Result.isFailure(read)) return assert.strictEqual(read.failure._tag, "AbiError");
      const theirs = Result.try(() => viem.decodeAbiParameters([parameter], data));
      // viem refuses an empty text whose length is the last word, which Solidity reads
      if (Result.isFailure(theirs)) {
        return assert.strictEqual(
          (theirs.failure as Error).name,
          "PositionOutOfBoundsError",
          `read what viem refuses: ${data}`,
        );
      }
      assert.deepStrictEqual([read.success], lowercased(theirs.success));
    },
    { arbitrary: { runs: 200 } },
  );
});
