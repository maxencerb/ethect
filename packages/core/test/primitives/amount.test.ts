import { assert, describe, it } from "@effect/vitest";
import { Cause, Config, ConfigProvider, Effect, Logger, Result, Schema } from "effect";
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

// the first key of anvil, and the phrase it comes from
const KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const PHRASE = "test test test test test test test test test test test junk";
const DIGITS = "7".repeat(64);
const NOT_A_NUMBER = "Expected an amount such as 1250.5, got ";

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
    for (const text of ["", " ", "\t"]) assert.strictEqual(refused(text, 6).reason._tag, "Empty");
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
      assert.strictEqual(refused(text, 6).reason._tag, "NotANumber", text);
    }
    for (const text of ["-1", "-0.5", "-0"]) {
      assert.strictEqual(refused(text, 6).reason._tag, "Negative", text);
    }
    for (const [text, decimals] of [
      ["1.1234567", 6],
      ["0.1", 0],
      ["0.0000001", 6],
    ] as const) {
      assert.strictEqual(refused(text, decimals).reason._tag, "TooManyDecimals", text);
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
      assert.strictEqual(error.reason._tag, "NotANumber");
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

  it("cuts the digits past those asked for, toward zero", () => {
    for (const [units, digits, text] of [
      [1_999_999n, 2, "1.99"],
      [1_999_999n, 0, "1"],
      [1_500_000n, 4, "1.5"],
      [1_000_001n, 3, "1"],
      [1_234_567n, 20, "1.234567"],
      [-1_999_999n, 2, "-1.99"],
    ] as const) {
      assert.strictEqual(Amount.format(units, 6, { digits }), text);
    }
  });

  it("counts them from the first that is not zero below one: what is held is never shown as zero", () => {
    for (const [units, digits, text] of [
      [500_000n, 4, "0.5"],
      [999_999n, 2, "0.99"],
      [12_345n, 2, "0.012"],
      [10_010n, 2, "0.01"],
      [99n, 1, "0.00009"],
      [-99n, 1, "-0.00009"],
      [1n, 4, "0.000001"],
      [0n, 4, "0"],
      // none is kept
      [999_999n, 0, "0"],
      [-999_999n, 0, "0"],
    ] as const) {
      assert.strictEqual(Amount.format(units, 6, { digits }), text);
    }
    assert.strictEqual(Amount.format(1n, 18, { digits: 2 }), "0.000000000000000001");
    assert.strictEqual(Amount.format(0n, 0, { digits: 2 }), "0");
  });

  it("refuses decimals no token has, whatever the text: no amount is made of them", () => {
    // a field that is missing is `undefined`, or `NaN` once read as a number
    const untyped = [undefined, null, "6", 6n, Symbol("6")] as unknown as ReadonlyArray<number>;
    const numbers = [-1, 1.5, 256, 1e9, Number.NaN, Number.POSITIVE_INFINITY];
    for (const decimals of [...numbers, ...untyped]) {
      for (const text of ["100", "7.5", "", "abc"]) {
        const error = refused(text, decimals);
        assert.strictEqual(error.reason._tag, "InvalidDecimals");
        assert.include(error.message, "a whole number from 0 to 255");
      }
      // no error to give: what is shown is no amount, and Intl shows it as none
      assert.strictEqual<string>(Amount.format(1_500_000n, decimals), "NaN");
      assert.strictEqual(new Intl.NumberFormat("en").format(Amount.format(1n, decimals)), "NaN");
    }
    assert.include(refused("1", Number.NaN).message, "got NaN");
    assert.include(refused("1", untyped[2]!).message, "got a value of type string");
    // the most a uint8 says
    assert.strictEqual(parsed("1", 255), 10n ** 255n);
    assert.strictEqual(Amount.format(10n ** 255n, 255), "1");
  });

  it("a number of digits that is none cuts nothing", () => {
    for (const digits of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      assert.strictEqual(Amount.format(1_239_000n, 6, { digits }), "1.239");
    }
  });

  it("quotes a short text whole, and names what does not show", () => {
    // pasted with a space of no width at its end, which `trim` leaves
    const pasted = refused(`1.5${String.fromCodePoint(0x200b)}`, 6);
    assert.strictEqual(pasted.message, "Expected an amount such as 1250.5, got 1.5<U+200B>");
    assert.strictEqual(refused("1.55", 1).message, "Expected 1 decimal at most, got 1.55");
    const most = "x".repeat(24);
    assert.strictEqual(refused(` ${most} `, 6).message, `${NOT_A_NUMBER}${most}`);
  });

  it("quotes nothing of a text of more than 24 characters: it can be a secret", () => {
    for (const [text, decimals, message] of [
      ["x".repeat(25), 6, `${NOT_A_NUMBER}a text of 25 characters`],
      [KEY, 9, `${NOT_A_NUMBER}a text of 66 characters`],
      [KEY.slice(2), 9, `${NOT_A_NUMBER}a text of 64 characters`],
      [PHRASE, 18, `${NOT_A_NUMBER}a text of ${PHRASE.length} characters`],
      // the two other sentences are for digits alone, which a key can be as well
      [`-${DIGITS}`, 9, "Expected an amount with no minus sign, got a text of 65 characters"],
      [`0.${DIGITS}`, 9, "Expected 9 decimals at most, got a text of 66 characters"],
    ] as const) {
      const error = refused(text, decimals);
      assert.strictEqual(error.message, message);
      // a form shows what was typed: the field keeps it
      assert.strictEqual(error.value, text);
    }
  });

  it.effect("a secret in the variable of an amount is in no failure, and in no log", () =>
    Effect.gen(function* () {
      const fee = Amount.schema(9);
      for (const secret of [KEY, PHRASE]) {
        const env = ConfigProvider.fromUnknown({ MAX_FEE_GWEI: secret });
        const readings: ReadonlyArray<Effect.Effect<unknown, Error>> = [
          Amount.parse(secret, 9),
          Schema.decodeUnknownEffect(fee)(secret),
          Config.schema(fee, "MAX_FEE_GWEI").parse(env),
          Config.schema(Schema.RedactedFromValue(fee), "MAX_FEE_GWEI").parse(env),
        ];
        for (const reading of readings) {
          const cause = yield* Effect.flip(Effect.sandbox(reading));
          const written: Array<string> = [Cause.pretty(cause), String(Cause.squash(cause))];
          const kept = Logger.make((entry) => {
            written.push(Logger.formatLogFmt.log(entry));
            written.push(JSON.stringify(Logger.formatStructured.log(entry)));
          });
          yield* Effect.logError("No fee", cause).pipe(Effect.provide(Logger.layer([kept])));
          assert.lengthOf(written, 4);
          const all = written.join("\n");
          assert.include(all, `a text of ${secret.length} characters`);
          // the first characters are what the message quoted
          assert.notInclude(all, secret.slice(0, 8));
          assert.notInclude(all, secret.slice(-8));
        }
      }
    }),
  );

  it("reads a text of a million digits in no time", () => {
    // the slow part was quadratic: a hundred thousand zeros took three seconds
    const started = performance.now();
    assert.strictEqual(refused(`0.${"0".repeat(1_000_000)}1`, 18).reason._tag, "TooManyDecimals");
    assert.strictEqual(parsed(`1.${"0".repeat(1_000_000)}`, 18), Amount.ether);
    assert.isBelow(performance.now() - started, 1_000);
  });

  it.prop("writes what viem writes, and reads it back", [Units, Decimals], ([units, decimals]) => {
    const text = Amount.format(units, decimals);
    assert.strictEqual(text, formatUnits(units, decimals));
    if (units >= 0n) {
      assert.strictEqual(parsed(text, decimals), units);
      assert.strictEqual(Schema.decodeSync(Amount.schema(decimals))(text), units);
      assert.strictEqual(parsed(text, decimals), parseUnits(text, decimals));
    }
  });

  it.effect("as a Schema, reads and writes the same text, and fails with the same sentence", () =>
    Effect.gen(function* () {
      const Usdc = Amount.schema(6);
      const decode = Schema.decodeUnknownEffect(Usdc);
      assert.strictEqual(yield* decode(" 1.50 "), 1_500_000n);
      assert.strictEqual(yield* decode("0"), 0n);
      assert.strictEqual(yield* Schema.encodeEffect(Usdc)(1_500_000n), "1.5");
      assert.strictEqual(yield* Schema.encodeEffect(Usdc)(1_234_567n), "1.234567");
      for (const [text, decimals] of [
        ["1,5", 6],
        ["1.1234567", 6],
        ["-1", 6],
        ["", 6],
        ["1", Number.NaN],
      ] as const) {
        const { message } = yield* Effect.flip(
          Schema.decodeUnknownEffect(Amount.schema(decimals))(text),
        );
        assert.include(message, refused(text, decimals).message);
      }
      // what could not be read back is not written
      assert.isTrue(yield* Effect.isFailure(Schema.encodeEffect(Usdc)(-1n)));
      for (const decimals of [Number.NaN, -1, 1.5, 256]) {
        const writing = Schema.encodeEffect(Amount.schema(decimals))(1n);
        const { message } = yield* Effect.flip(writing);
        assert.include(message, refused("1", decimals).message);
      }
    }),
  );

  it.effect("as a Config, reads a fee in gwei, and says the variable that is wrong", () =>
    Effect.gen(function* () {
      const fee = Config.schema(Amount.schema(9), "MAX_FEE_GWEI");
      const from = (env: Record<string, string>) => fee.parse(ConfigProvider.fromUnknown(env));
      assert.strictEqual(yield* from({ MAX_FEE_GWEI: "0.05" }), 50_000_000n);
      const { message } = yield* Effect.flip(from({ MAX_FEE_GWEI: "30 gwei" }));
      assert.include(message, "MAX_FEE_GWEI");
      assert.include(message, "Expected an amount such as 1250.5, got 30 gwei");
    }),
  );

  it.prop(
    "shows the start of the exact amount, and zero for zero alone",
    [Units, Decimals, Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 20 }))],
    ([units, decimals, digits]) => {
      const shown = Amount.format(units, decimals, { digits });
      const held = Amount.format(units, decimals);
      // the text of all the digits, stopped earlier
      assert.isTrue(held.startsWith(shown));
      assert.strictEqual(shown === "0", units === 0n);
    },
  );

  it.prop("never throws, whatever the text", [Schema.String, Decimals], ([text, decimals]) => {
    const result = Amount.parseResult(text, decimals);
    if (Result.isFailure(result)) assert.strictEqual(result.failure.value, text);
    else assert.isTrue(result.success >= 0n);
  });
});
