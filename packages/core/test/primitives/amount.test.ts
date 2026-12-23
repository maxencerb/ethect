import { assert, describe, it } from "@effect/vitest";
import { Effect, Result, Schema } from "effect";
import { formatUnits, maxUint256, parseUnits } from "viem";
import { Amount } from "../../src/index.ts";

const parsed = (text: string, decimals: number) =>
  Result.getOrThrow(Amount.parseResult(text, decimals));
const refused = (text: string, decimals: number) =>
  Result.getOrThrow(Result.flip(Amount.parseResult(text, decimals)));

const Decimals = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 40 }));
const Units = Schema.BigInt.check(
  Schema.isBetweenBigInt({ minimum: -(2n ** 128n), maximum: 2n ** 256n }),
);

describe("Amount", () => {
  it("has the units Solidity has, and the largest uint256", () => {
    assert.strictEqual(Amount.ether, 10n ** 18n);
    assert.strictEqual(Amount.gwei, 10n ** 9n);
    assert.strictEqual(Amount.maxUint256, maxUint256);
  });

  it("reads the text of an amount", () => {
    for (const [text, decimals, units] of [
      ["1.5", 6, 1_500_000n],
      [" 1.5 ", 6, 1_500_000n],
      ["1.", 6, 1_000_000n],
      [".5", 6, 500_000n],
      ["0", 6, 0n],
      [".0", 0, 0n],
      ["007", 0, 7n],
      ["1.0", 0, 1n],
      ["1.50", 1, 15n],
      ["1.123456", 6, 1_123_456n],
      ["1.1234560", 6, 1_123_456n],
      ["0.000000000000000001", 18, 1n],
      ["12345678901234567890.5", 1, 123456789012345678905n],
    ] as const) {
      assert.strictEqual(parsed(text, decimals), units, `${text} at ${decimals}`);
    }
  });

  it("says why a text is no amount", () => {
    for (const text of ["", " ", "\t"]) assert.strictEqual(refused(text, 6).reason, "Empty");
    for (const text of [
      "abc",
      ".",
      "-",
      "-.",
      "1,5",
      "1.2.3",
      "1e6",
      "0x10",
      "+1",
      "1 000",
      "--1",
    ]) {
      assert.strictEqual(refused(text, 6).reason, "NotANumber", text);
    }
    for (const text of ["-1", "-0.5", "-0"]) {
      assert.strictEqual(refused(text, 6).reason, "Negative", text);
    }
    for (const [text, decimals] of [
      ["1.1234567", 6],
      ["0.1", 0],
      ["0.0000001", 6],
    ] as const) {
      assert.strictEqual(refused(text, decimals).reason, "TooManyDecimals", text);
    }
    const error = refused(" 1.1234567", 6);
    assert.strictEqual(error._tag, "AmountError");
    assert.strictEqual(error.value, " 1.1234567");
    assert.strictEqual(error.message, "Expected 6 decimals at most, got 1.1234567");
  });

  it.effect("parse is parseResult as an effect", () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* Amount.parse("2.5", 18), (5n * Amount.ether) / 2n);
      const error = yield* Effect.flip(Amount.parse("two", 18));
      assert.instanceOf(error, Amount.Error);
      assert.strictEqual(error.reason, "NotANumber");
    }),
  );

  it("writes every digit, with no exponent and no zero at the end", () => {
    for (const [units, decimals, text] of [
      [1_500_000n, 6, "1.5"],
      [0n, 6, "0"],
      [1n, 18, "0.000000000000000001"],
      [10n ** 18n + 1n, 18, "1.000000000000000001"],
      [1_000_000n, 6, "1"],
      [7n, 0, "7"],
      [100n, 0, "100"],
      [-1_500_000n, 6, "-1.5"],
      [-1n, 6, "-0.000001"],
    ] as const) {
      assert.strictEqual(Amount.format(units, decimals), text);
    }
  });

  it("drops the digits past those asked for, and never rounds up", () => {
    for (const [units, digits, text] of [
      [1_999_999n, 2, "1.99"],
      [1_999_999n, 0, "1"],
      [1_500_000n, 4, "1.5"],
      [1_000_001n, 3, "1"],
      [1_234_567n, 20, "1.234567"],
      [99n, 2, "0"],
      [-99n, 2, "0"],
      [-1_999_999n, 2, "-1.99"],
    ] as const) {
      assert.strictEqual(Amount.format(units, 6, { digits }), text);
    }
  });

  it("reads a number of decimals no token has as a count, and never throws", () => {
    for (const decimals of [
      -1,
      1.5,
      Number.NaN,
      Number.NEGATIVE_INFINITY,
      Number.POSITIVE_INFINITY,
    ]) {
      assert.strictEqual(parsed("7", decimals), 7n);
      assert.strictEqual(Amount.format(7n, decimals), "7");
      assert.strictEqual(refused("7.5", decimals).reason, "TooManyDecimals");
    }
    // the most a uint8 says
    assert.strictEqual(parsed("1", 1e9), 10n ** 255n);
  });

  it.prop("writes what viem writes, and reads it back", [Units, Decimals], ([units, decimals]) => {
    const text = Amount.format(units, decimals);
    assert.strictEqual(text, formatUnits(units, decimals));
    if (units >= 0n) {
      assert.strictEqual(parsed(text, decimals), units);
      assert.strictEqual(parsed(text, decimals), parseUnits(text, decimals));
    }
  });

  it.prop("never throws, whatever the text", [Schema.String, Decimals], ([text, decimals]) => {
    const result = Amount.parseResult(text, decimals);
    if (Result.isFailure(result)) assert.strictEqual(result.failure.value, text);
    else assert.isTrue(result.success >= 0n);
  });
});
