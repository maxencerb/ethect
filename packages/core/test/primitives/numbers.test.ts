import { assert, describe, it } from "@effect/vitest";
import { Effect, Result, Schema } from "effect";
import * as viem from "viem";
import { Abi, Hex } from "../../src/index.ts";

const Size = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 32 }));
const Word = Hex.sized(32);

/** What was written, or the tag of the reason. */
const written = (result: Result.Result<Hex.Hex, Hex.Error>) =>
  Result.match(result, { onSuccess: (hex) => hex, onFailure: ({ reason }) => reason._tag });

const theirs = (write: () => Hex.Hex) =>
  Result.match(Result.try(write), { onSuccess: (hex) => hex, onFailure: () => "OutOfRange" });

describe("Hex: numbers", () => {
  it("writes a number in the digits it needs, or in all the bytes of its size", () => {
    assert.strictEqual(written(Hex.fromBigIntResult(436n)), "0x1b4");
    assert.strictEqual(written(Hex.fromBigIntResult(0n)), "0x0");
    assert.strictEqual(written(Hex.fromBigIntResult(436n, { size: 4 })), "0x000001b4");
    assert.strictEqual(written(Hex.fromBigIntResult(-1n, { size: 2, signed: true })), "0xffff");
  });

  it("refuses what does not fit, and cuts nothing", () => {
    const refused: ReadonlyArray<Parameters<typeof Hex.fromBigIntResult>> = [
      [-1n],
      [-1n, { size: 32 }],
      [256n, { size: 1 }],
      [128n, { size: 1, signed: true }],
      [-129n, { size: 1, signed: true }],
      [1n, { size: 0 }],
      [1n, { size: 33 }],
      [1n, { size: 1.5 }],
      [1n, { size: Number.NaN }],
      [1n, { signed: true } as never],
      [1 as never],
    ];
    for (const args of refused) {
      assert.strictEqual(written(Hex.fromBigIntResult(...args)), "OutOfRange", String(args[0]));
    }
    const error = Result.getOrThrow(Result.flip(Hex.fromBigIntResult(256n, { size: 1 })));
    assert.strictEqual(error.message, "256 does not fit in uint8");
    assert.strictEqual(error.value, "256");
  });

  it.effect("reads a number, the sign in its first bit when it has one", () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* Hex.toBigInt("0x1b4"), 436n);
      assert.strictEqual(yield* Hex.toBigInt("0x"), 0n);
      assert.strictEqual(yield* Hex.toBigInt("0x", { signed: true }), 0n);
      assert.strictEqual(yield* Hex.toBigInt("0xff"), 255n);
      assert.strictEqual(yield* Hex.toBigInt("0xff", { signed: true }), -1n);
      assert.strictEqual(yield* Hex.toBigInt("0x00ff", { signed: true }), 255n);
      // three digits are two bytes, the first of them 0x0f
      assert.strictEqual(yield* Hex.toBigInt("0xfff", { signed: true }), 4095n);
      for (const hex of ["", "12", "0xzz", "-0x1", "0x 1"] as ReadonlyArray<Hex.Hex>) {
        const error = yield* Effect.flip(Hex.toBigInt(hex));
        assert.strictEqual(error.reason._tag, "Characters");
      }
    }),
  );

  it.prop(
    "writes what viem writes, and reads it back",
    [Word, Size, Size],
    ([word, room, size]) => {
      // a number of `room` bytes, for a size that holds it or not
      const digits = Hex.slice(word, -room);
      const value = BigInt(digits);
      const unsigned = Hex.fromBigIntResult(value, { size });
      assert.strictEqual(
        written(unsigned),
        theirs(() => viem.numberToHex(value, { size })),
      );
      const negative = BigInt.asIntN(room * 8, value);
      const signed = Hex.fromBigIntResult(negative, { size, signed: true });
      assert.strictEqual(
        written(signed),
        theirs(() => viem.numberToHex(negative, { size, signed: true })),
      );
      assert.strictEqual(written(Hex.fromBigIntResult(value)), viem.numberToHex(value));
      for (const [result, number, as] of [
        [unsigned, value, { signed: false }],
        [signed, negative, { signed: true }],
      ] as const) {
        if (Result.isFailure(result)) continue;
        assert.deepStrictEqual(Hex.toBigIntResult(result.success, as), Result.succeed(number));
        assert.strictEqual(viem.hexToBigInt(result.success, as), number);
      }
    },
  );

  it.prop("writes 32 bytes as the ABI does", [Word], ([word]) => {
    assert.strictEqual(written(Hex.fromBigIntResult(BigInt(word), { size: 32 })), word);
    const negative = BigInt.asIntN(256, BigInt(word));
    assert.deepStrictEqual(Hex.toBigIntResult(word, { signed: true }), Result.succeed(negative));
    assert.deepStrictEqual(Abi.encodeResult(Abi.int256, negative), Result.succeed(word));
  });
});
