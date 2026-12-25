import { assert, describe, expectTypeOf, it } from "@effect/vitest";
import { Effect, Exit, Result, Schema } from "effect";
import { encodeAbiParameters } from "viem";
import { Abi, type Address, Fn, type Hex } from "../../src/index.ts";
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

const text = Abi.oneOf([Abi.string, text32]);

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
      const three = Abi.oneOf([Abi.string, Abi.bytes, Abi.bytes32]);
      // a string reads as one
      const string = encodeAbiParameters([{ type: "string" }], ["MKR"]);
      assert.strictEqual(yield* Abi.decode(three, string), "MKR");
      // bytes are laid out as a string is: they read as one, the bytes never tried
      const bytes = encodeAbiParameters([{ type: "bytes" }], ["0xff00fe"]);
      assert.strictEqual(yield* Abi.decode(three, bytes), "\uFFFD\u0000\uFFFD");
      // one word is no string and no bytes: it reads as 32 bytes
      assert.strictEqual(yield* Abi.decode(three, MKR), MKR);
      // a word of 32 bytes inside: what is no text reads as the bytes, which is how they differ
      const words = Abi.oneOf([Abi.array(Abi.bytes32), Abi.string]);
      const pairs = encodeAbiParameters([{ type: "bytes32[]" }], [[MKR]]);
      assert.deepStrictEqual(yield* Abi.decode(words, pairs), [MKR]);
    }),
  );

  it.effect("fails as the last of its types does, when none fits", () =>
    Effect.gen(function* () {
      const failed = yield* Effect.flip(Abi.decode(Abi.oneOf([Abi.string, Abi.bool]), MKR));
      assert.instanceOf(failed, Abi.Error);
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
      const symbol = Fn.view("symbol", { inputs: [text], outputs: text });
      assert.strictEqual(symbol.signature, "symbol(string)");
      // a value is written as the first type, whatever it looks like: 32 bytes as a string
      assert.strictEqual(
        yield* Abi.encode(text, MKR),
        encodeAbiParameters([{ type: "string" }], [MKR]),
      );
      // the first refuses what it cannot write: the next is not tried
      const refused = yield* Effect.flip(
        Abi.encode(Abi.oneOf([Abi.array(Abi.uint8), Abi.bytes32]), MKR as never),
      );
      assert.instanceOf(refused, Abi.Error);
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

  it.effect("is refused when a static type is not the last", () =>
    Effect.gen(function* () {
      const string = encodeAbiParameters([{ type: "string" }], ["MKR"]);
      // each of these would read the offset of a string as their value: 0x…20, 32n, 0x…0020
      for (const hiding of [
        Abi.oneOf([Abi.bytes32, Abi.string]),
        Abi.oneOf([Abi.uint256, Abi.string]),
        Abi.oneOf([Abi.address, Abi.string]),
        Abi.oneOf([Abi.string, Abi.bytes32, Abi.uint256]),
        // two static types, though a bool refuses most words
        Abi.oneOf([Abi.bool, Abi.uint256]),
        // an Abi.oneOf with a static type of its own counts as static
        Abi.oneOf([Abi.oneOf([Abi.string, Abi.bytes32]), Abi.bytes]),
      ]) {
        assert.strictEqual(layoutOf(hiding as Abi.Type<unknown>).kind, "invalid");
        const failed = yield* Effect.flip(Abi.decode(hiding as Abi.Type<unknown>, string));
        assert.include(failed.message, "only the last may be static");
        assert.include(failed.message, "Put the dynamic types first");
      }
      // the dynamic types first: what viem reads
      assert.strictEqual(yield* Abi.decode(Abi.oneOf([Abi.string, Abi.bytes32]), string), "MKR");
      // a nested Abi.oneOf whose types are all dynamic is dynamic, and one last may be static
      const nested = Abi.oneOf([
        Abi.oneOf([Abi.string, Abi.bytes]),
        Abi.oneOf([Abi.string, Abi.bytes32]),
      ]);
      assert.strictEqual(yield* Abi.decode(nested, string), "MKR");
      assert.strictEqual(yield* Abi.decode(nested, MKR), MKR);
    }),
  );

  it.effect("reads an answer within the decoder's bound: a failed try stays spent", () =>
    Effect.gen(function* () {
      // 100 items point at one array of 100 uint8 whose last is 256: each item reads it whole as
      // uint8[] and fails, then reads its own word as bytes32. That is 100 times the array:
      // more than the 32 reads over the data the decoder allows, so it is refused, not slow
      const word = (value: number) => value.toString(16).padStart(64, "0");
      const items = 100;
      const length = 100;
      const data = `0x${[
        word(32),
        word(items),
        ...Array.from({ length: items }, () => word(items * 32)),
        word(length),
        ...Array.from({ length: length - 1 }, () => word(1)),
        word(256),
      ].join("")}` as Hex.Hex;
      const hostile = Abi.array(Abi.oneOf([Abi.array(Abi.uint8), Abi.bytes32]));
      const failed = yield* Effect.flip(Abi.decode(hostile, data));
      assert.include(failed.message, "read again and again");
      // 1,000 texts in 32 bytes, each tried as a string first, still decode
      const texts = encodeAbiParameters([{ type: "bytes32[]" }], [Array(1000).fill(MKR)]);
      const read = yield* Abi.decode(Abi.array(text), texts);
      assert.strictEqual(read.length, 1000);
      assert.isTrue(read.every((one) => one === "MKR"));
    }),
  );

  it.effect("beside other values, can read a later word as the offset of its first type", () =>
    Effect.gen(function* () {
      // the doc's example: 64 points at "hello", so it reads as a string
      const data = encodeAbiParameters([{ type: "uint256" }, { type: "string" }], [64n, "hello"]);
      assert.deepStrictEqual(
        yield* Abi.decode([Abi.oneOf([Abi.string, Abi.uint256]), Abi.string], data),
        ["hello", "hello"],
      );
      // alone, the word is no offset that fits: it reads as the second
      const alone = encodeAbiParameters([{ type: "uint256" }], [64n]);
      assert.strictEqual(yield* Abi.decode(Abi.oneOf([Abi.string, Abi.uint256]), alone), 64n);
    }),
  );

  it.effect("does not move on when a type of its own refuses after reading", () =>
    Effect.gen(function* () {
      class Over extends Error {}
      const short = Abi.string.pipe(
        Abi.mapOrFail({
          decode: (value: string) =>
            value.length > 3 ? Result.fail(new Over()) : Result.succeed(value),
          encode: (value: string) => Result.succeed(value),
        }),
      );
      const long = encodeAbiParameters([{ type: "string" }], ["USDC"]);
      // the string reads "USDC", its own refusal follows: the bytes are not tried
      const failed = yield* Effect.flip(Abi.decode(Abi.oneOf([short, Abi.bytes]), long));
      assert.instanceOf(failed, Over);
    }),
  );

  it.effect("in a struct, a tuple or an array of fixed length, is laid out as its first", () =>
    Effect.gen(function* () {
      // dynamic shapes read in their places
      const Pair = Abi.struct({ ticker: Abi.oneOf([Abi.string, Abi.bytes]), amount: Abi.uint256 });
      const pair = encodeAbiParameters(
        [{ type: "tuple", components: [{ type: "string" }, { type: "uint256" }] }],
        [["USDC", 9n]],
      );
      assert.deepStrictEqual(yield* Abi.decode(Pair, pair), { ticker: "USDC", amount: 9n });
      // the struct is read as a struct of a string, which is dynamic: 32 bytes in place are
      // not found where its offset says, and the decoder says so
      const Ticker = Abi.struct({ ticker: text, amount: Abi.uint256 });
      const inPlace = encodeAbiParameters(
        [{ type: "tuple", components: [{ type: "bytes32" }, { type: "uint256" }] }],
        [[MKR, 9n]],
      );
      const failed = yield* Effect.flip(Abi.decode(Ticker, inPlace));
      assert.include(failed.message, "outside the data");
      // the same in an array of fixed length
      const pair32 = encodeAbiParameters([{ type: "bytes32[2]" }], [[MKR, MKR]]);
      const fixed = yield* Effect.flip(Abi.decode(Abi.array(text, 2), pair32));
      assert.instanceOf(fixed, Abi.Error);
      assert.deepStrictEqual(yield* Abi.decode(Ticker, pair), { ticker: "USDC", amount: 9n });
    }),
  );

  it.effect("a lone word reads as its last, static type: an offset must lead past its head", () =>
    Effect.gen(function* () {
      const zero = `0x${"00".repeat(32)}` as Hex.Hex;
      assert.strictEqual(yield* Abi.decode(Abi.oneOf([Abi.string, Abi.uint256]), zero), 0n);
      assert.strictEqual(yield* Abi.decode(Abi.oneOf([Abi.string, Abi.bytes32]), zero), zero);
      const address = `0x${"00".repeat(20)}` as Address.Address;
      assert.strictEqual(yield* Abi.decode(Abi.oneOf([Abi.bytes, Abi.address]), zero), address);
      assert.strictEqual(
        yield* Abi.decode(Abi.oneOf([Abi.array(Abi.uint256), Abi.address]), zero),
        address,
      );
      // a real empty string leads past its head: still a string
      const empty = encodeAbiParameters([{ type: "string" }], [""]);
      assert.strictEqual(yield* Abi.decode(Abi.oneOf([Abi.string, Abi.uint256]), empty), "");
      // two words of zeros as two items of a fixed array: the array's offset is 0, and each
      // item's word is then read as its own zero offset, so each reads as 32 bytes
      const two = `0x${"00".repeat(64)}` as Hex.Hex;
      assert.deepStrictEqual(
        yield* Abi.decode(Abi.array(Abi.oneOf([Abi.string, Abi.bytes32]), 2), two),
        [zero, zero],
      );
      // a struct of (0, 9): its offset 0 makes the struct start at the word of zeros, whose
      // field reads as 32 bytes, and 9 as the amount
      const Ticker = Abi.struct({
        ticker: Abi.oneOf([Abi.string, Abi.bytes32]),
        amount: Abi.uint256,
      });
      const nine = encodeAbiParameters([{ type: "bytes32" }, { type: "uint256" }], [zero, 9n]);
      assert.deepStrictEqual(yield* Abi.decode(Ticker, nine), { ticker: zero, amount: 9n });
    }),
  );

  it.effect("two dynamic types of one layout are told apart only by their own checks", () =>
    Effect.gen(function* () {
      // bytes[] of 32-byte items, each 0x…01: the first item is read as a uint8[] whose length
      // is its own, 32, and whose items are the words after it: its 32 bytes, 1, then the next
      // item's length, 32, and bytes, 1, and so on into the items after
      const item = `0x${"00".repeat(31)}01` as Hex.Hex;
      const data = encodeAbiParameters([{ type: "bytes[]" }], [Array(20).fill(item)]);
      const read = yield* Abi.decode(Abi.array(Abi.oneOf([Abi.array(Abi.uint8), Abi.bytes])), data);
      assert.strictEqual(read.length, 20);
      assert.deepStrictEqual(
        read[0],
        Array.from({ length: 32 }, (_, index) => (index % 2 === 0 ? 1 : 32)),
      );
    }),
  );

  it.effect("an honest answer is never refused by the decoder's bound", () =>
    Effect.gen(function* () {
      // 1,000 items of the last of three dynamic types of different layouts: each item refuses
      // a bool[], then a (uint8, string), then reads as uint256[]
      const big = 2n ** 200n;
      const items = Array.from({ length: 1000 }, () => [big, big, big]);
      const data = encodeAbiParameters([{ type: "uint256[][]" }], [items]);
      const three = Abi.oneOf([
        Abi.array(Abi.bool),
        Abi.tuple([Abi.uint8, Abi.string]),
        Abi.array(Abi.uint256),
      ]);
      const read = yield* Abi.decode(Abi.array(three), data);
      assert.strictEqual(read.length, 1000);
      assert.deepStrictEqual(read[999], [big, big, big]);
    }),
  );

  it.effect("refuses types that take different room among the values around them", () =>
    Effect.gen(function* () {
      const wide = Abi.oneOf([Abi.uint256, Abi.tuple([Abi.uint256, Abi.uint256])]);
      assert.strictEqual(layoutOf(wide).kind, "invalid");
      const failed = yield* Effect.flip(Abi.encode(wide, 1n));
      assert.include(failed.message, "take the same room");
      // a type that is none is refused as everywhere
      const none = Abi.oneOf([Abi.uint256, {} as never]);
      assert.strictEqual(layoutOf(none).kind, "invalid");
    }),
  );

  it("has the Schema of the first", () => {
    const schema = Abi.schema(text);
    assert.isTrue(Schema.is(schema)("MKR"));
    assert.isFalse(Schema.is(schema)(1));
    // two types whose Schemas differ: the first's is the one
    const either = Abi.schema(Abi.oneOf([Abi.string, Abi.uint256]));
    assert.isTrue(Schema.is(either)("text"));
    assert.isFalse(Schema.is(either)(1n));
    assert.isTrue(Schema.is(Abi.schema(Abi.uint256))(1n));
  });

  it("is typed by the union of its types", () => {
    expectTypeOf(text).toEqualTypeOf<Abi.Type<string, never>>();
    const either = Abi.oneOf([Abi.string, Abi.uint256]);
    expectTypeOf(either).toEqualTypeOf<Abi.Type<string | bigint, never>>();
    class Over extends Error {}
    const failing = Abi.uint8.pipe(
      Abi.mapOrFail({
        decode: (value: number) => (value > 1 ? Result.fail(new Over()) : Result.succeed(value)),
        encode: (value: number) => Result.succeed(value),
      }),
    );
    expectTypeOf(Abi.oneOf([Abi.array(Abi.uint8), failing])).toEqualTypeOf<
      Abi.Type<number | ReadonlyArray<number>, Over>
    >();
  });
});
