import { assert, describe, expectTypeOf, it } from "@effect/vitest";
import { Effect, Exit, Result, Schema } from "effect";
import { encodeAbiParameters } from "viem";
import { Abi, AbiError, type Address, Fn, type Hex } from "../../src/index.ts";
import { layoutOf } from "../../src/abi/Type.ts";

/** Text in 32 bytes, as DSToken answers `symbol`: the bytes before the first zero. */
const text32 = Abi.bytes32.pipe(
  Abi.map({
    decode: (word: Hex.Hex) => Buffer.from(word.slice(2), "hex").toString("utf8").split("\0")[0]!,
    encode: (text: string) =>
      `0x${Buffer.from(text, "utf8").toString("hex").padEnd(64, "0")}` as Hex.Hex,
  }),
);

/** What MKR answers `symbol()` with, as `cast call` gives it on mainnet. */
const MKR = "0x4d4b520000000000000000000000000000000000000000000000000000000000";
/** What USDC answers `symbol()` with, as `cast call` gives it on mainnet. */
const USDC =
  "0x000000000000000000000000000000000000000000000000000000000000002000000000000000000000000000000000000000000000000000000000000000045553444300000000000000000000000000000000000000000000000000000000";

const text = Abi.oneOf(Abi.string, text32);

describe("Abi.oneOf", () => {
  it.effect("decodes with the first of its types the bytes fit", () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* Abi.decode(text, USDC), "USDC");
      assert.strictEqual(yield* Abi.decode(text, MKR), "MKR");
      // a string is two words at least: one word never decodes as one
      const string = yield* Effect.exit(Abi.decode(Abi.string, MKR));
      assert.isTrue(Exit.isFailure(string));
    }),
  );

  it.effect("tries its types in order: the first that fits wins", () =>
    Effect.gen(function* () {
      // both fit a word: the first decodes it
      const word = encodeAbiParameters([{ type: "uint256" }], [7n]);
      assert.strictEqual(yield* Abi.decode(Abi.oneOf(Abi.uint256, Abi.bytes32), word), 7n);
      assert.strictEqual(yield* Abi.decode(Abi.oneOf(Abi.bytes32, Abi.uint256), word), word);
      // a bool is refused for a word that is not 0 or 1, and the next is tried
      assert.strictEqual(yield* Abi.decode(Abi.oneOf(Abi.bool, Abi.uint256), word), 7n);
    }),
  );

  it.effect("fails as the last of its types does, when none fits", () =>
    Effect.gen(function* () {
      const failed = yield* Effect.flip(Abi.decode(Abi.oneOf(Abi.string, Abi.bool), MKR));
      assert.instanceOf(failed, AbiError.AbiError);
      assert.include(failed.message, "is not bool");
      // what the last says, as the type of the last alone says it
      const alone = yield* Effect.flip(Abi.decode(Abi.bool, MKR));
      assert.include(failed.message, alone.message.slice(alone.message.indexOf(":") + 1).trim());
    }),
  );

  it.effect("encodes with the first, and is the first's Solidity type", () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* Abi.encode(text, "USDC"), USDC);
      assert.strictEqual(layoutOf(text).signature, "string");
      const symbol = Fn.view()("symbol", { inputs: [text], output: text });
      assert.strictEqual(symbol.signature, "symbol(string)");
      // the first refuses what it cannot write: the next is not tried
      const word = Abi.oneOf(Abi.bytes32, text);
      const refused = yield* Effect.flip(Abi.encode(word, "MKR" as never));
      assert.instanceOf(refused, AbiError.AbiError);
    }),
  );

  it.effect("reads each of its places among the values of a call", () =>
    Effect.gen(function* () {
      // the string fits in the first, 32 bytes in the second, and the uint after both is read
      const data = encodeAbiParameters(
        [{ type: "string" }, { type: "bytes32" }, { type: "uint256" }],
        ["USDC", MKR, 5n],
      );
      assert.deepStrictEqual(yield* Abi.decode([text, text, Abi.uint256], data), [
        "USDC",
        "MKR",
        5n,
      ]);
    }),
  );

  it.effect("reads each item of an array in its place", () =>
    Effect.gen(function* () {
      const words = encodeAbiParameters([{ type: "bytes32[]" }], [[MKR, MKR]]);
      assert.deepStrictEqual(yield* Abi.decode(Abi.array(text), words), ["MKR", "MKR"]);
      const strings = encodeAbiParameters([{ type: "string[]" }], [["USDC", "DAI"]]);
      assert.deepStrictEqual(yield* Abi.decode(Abi.array(text), strings), ["USDC", "DAI"]);
    }),
  );

  it.effect("gives each type the reads the type before it spent", () =>
    Effect.gen(function* () {
      // 100 items point at one array of 100 bools whose last word is 2: each item
      // reads it whole as bool[] and fails, then reads its word as a uint256.
      // Spent, those reads would pass the 32 reads over the data that decoding allows.
      const word = (value: number) => value.toString(16).padStart(64, "0");
      const items = 100;
      const bools = 100;
      const data = `0x${[
        word(32),
        word(items),
        ...Array.from({ length: items }, () => word(items * 32)),
        word(bools),
        ...Array.from({ length: bools - 1 }, () => word(0)),
        word(2),
      ].join("")}` as Hex.Hex;
      const decoded = yield* Abi.decode(
        Abi.array(Abi.oneOf(Abi.array(Abi.bool), Abi.uint256)),
        data,
      );
      assert.deepStrictEqual(
        decoded,
        Array.from({ length: items }, () => BigInt(items * 32)),
      );
    }),
  );

  it.effect("in a struct or a tuple, is laid out as its first type", () =>
    Effect.gen(function* () {
      // types that agree on being dynamic read in their places
      const Pair = Abi.struct({ ticker: Abi.oneOf(Abi.bool, Abi.uint256), amount: Abi.uint256 });
      const pair = encodeAbiParameters(
        [{ type: "tuple", components: [{ type: "uint256" }, { type: "uint256" }] }],
        [[7n, 9n]],
      );
      assert.deepStrictEqual(yield* Abi.decode(Pair, pair), { ticker: 7n, amount: 9n });
      // a string and 32 bytes do not: a struct of them is read as a struct of a string, which
      // is dynamic, and 32 bytes in place are not found where an offset says
      const Ticker = Abi.struct({ ticker: text, amount: Abi.uint256 });
      const inPlace = encodeAbiParameters(
        [{ type: "tuple", components: [{ type: "bytes32" }, { type: "uint256" }] }],
        [[MKR, 9n]],
      );
      assert.isTrue(Exit.isFailure(yield* Effect.exit(Abi.decode(Ticker, inPlace))));
      const byOffset = encodeAbiParameters(
        [{ type: "tuple", components: [{ type: "string" }, { type: "uint256" }] }],
        [["USDC", 9n]],
      );
      assert.deepStrictEqual(yield* Abi.decode(Ticker, byOffset), { ticker: "USDC", amount: 9n });
    }),
  );

  it.effect("refuses types that take different room among the values around them", () =>
    Effect.gen(function* () {
      const wide = Abi.oneOf(Abi.uint256, Abi.tuple([Abi.uint256, Abi.uint256]));
      assert.strictEqual(layoutOf(wide).kind, "invalid");
      const failed = yield* Effect.flip(Abi.encode(wide, 1n));
      assert.include(failed.message, "take the same room");
      // a type that is none is refused as everywhere
      const none = Abi.oneOf(Abi.uint256, {} as never);
      assert.strictEqual(layoutOf(none).kind, "invalid");
    }),
  );

  it("has the Schema of the first", () => {
    const schema = Abi.schema(text);
    assert.isTrue(Schema.is(schema)("MKR"));
    assert.isFalse(Schema.is(schema)(1));
  });

  it("is typed by the union of its types", () => {
    expectTypeOf(text).toEqualTypeOf<Abi.Type<string, never>>();
    const either = Abi.oneOf(Abi.uint256, Abi.address);
    expectTypeOf(either).toEqualTypeOf<Abi.Type<bigint | Address.Address, never>>();
    class Over extends Error {}
    const failing = Abi.uint8.pipe(
      Abi.mapOrFail({
        decode: (value: number) => (value > 1 ? Result.fail(new Over()) : Result.succeed(value)),
        encode: (value: number) => Result.succeed(value),
      }),
    );
    expectTypeOf(Abi.oneOf(failing, Abi.uint8)).toEqualTypeOf<Abi.Type<number, Over>>();
  });
});
