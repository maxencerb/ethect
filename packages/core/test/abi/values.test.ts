import { assert, describe, it } from "@effect/vitest";
import { Effect, Result, Schema } from "effect";
import { Abi, type Address, type Hex } from "../../src/index.ts";
import { encodeParameters } from "../../src/abi/codec/parameters.ts";
import { left, words } from "./words.ts";
import { AbiError } from "../../src/errors/AbiError.ts";

const address = "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2" as Address.Address;

/** The message encoding fails with. The value is one the types refuse, or one they cannot see is wrong. */
const refused = <T>(type: Abi.Type<T>, value: unknown) =>
  Effect.map(Effect.flip(Abi.encode(type, value as T)), (failure) => {
    assert.strictEqual(failure._tag, "AbiError");
    return failure.message;
  });

describe("a value its type refuses is a failure of encoding", () => {
  it.effect("address: 20 bytes of lowercase hex, as `Address.make` gives", () =>
    Effect.gen(function* () {
      const expected =
        "Cannot encode address: Expected an address made by `Address.make` or `Address.makeUnsafe`";
      assert.strictEqual(yield* refused(Abi.address, address.toUpperCase()), expected);
      assert.strictEqual(yield* refused(Abi.address, "0x1234"), expected);
      assert.strictEqual(yield* Abi.encode(Abi.address, address), words(address.slice(2)));
    }),
  );

  it.effect("bool: a boolean", () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* refused(Abi.bool, 1), "Cannot encode bool: Expected boolean");
      assert.strictEqual(yield* Abi.encode(Abi.bool, true), words("1"));
    }),
  );

  it.effect("string: a text", () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* refused(Abi.string, 1n), "Cannot encode string: Expected string");
      // half a surrogate pair is no character: it is written as U+FFFD, as `TextEncoder` does
      assert.strictEqual(yield* Abi.encode(Abi.string, "\ud83e"), words("20", "3", left("efbfbd")));
    }),
  );

  it.effect("bytes: whole bytes of hex", () =>
    Effect.gen(function* () {
      const expected = "Cannot encode bytes: Expected hex of whole bytes";
      assert.strictEqual(yield* refused(Abi.bytes, "0xabc"), expected);
      assert.strictEqual(yield* refused(Abi.bytes, "abcd"), expected);
      assert.strictEqual(yield* refused(Abi.bytes, "0xzz"), expected);
      assert.strictEqual(yield* Abi.encode(Abi.bytes, "0xABcd"), words("20", "2", left("abcd")));
    }),
  );

  it.effect("bytesN: exactly N bytes", () =>
    Effect.gen(function* () {
      const expected = "Cannot encode bytes4: Expected 4 bytes of hex";
      assert.strictEqual(yield* refused(Abi.bytes4, "0xaabbcc"), expected);
      assert.strictEqual(yield* refused(Abi.bytes4, "0xaabbccddee"), expected);
      assert.include(yield* refused(Abi.bytes1, "0x"), "Expected 1 byte of hex");
      assert.strictEqual(yield* Abi.encode(Abi.bytes4, "0xAABBCCDD"), words(left("aabbccdd")));
    }),
  );

  it.effect("an integer of 48 bits or fewer: a whole number, in range", () =>
    Effect.gen(function* () {
      assert.strictEqual(
        yield* refused(Abi.uint8, 256),
        "Cannot encode uint8: 256 does not fit in uint8",
      );
      assert.strictEqual(
        yield* refused(Abi.uint8, -1),
        "Cannot encode uint8: -1 does not fit in uint8",
      );
      assert.strictEqual(
        yield* refused(Abi.int24, 8388608),
        "Cannot encode int24: 8388608 does not fit in int24",
      );
      assert.strictEqual(
        yield* refused(Abi.uint32, 1.5),
        "Cannot encode uint32: Expected an integer",
      );
      assert.strictEqual(
        yield* refused(Abi.uint32, Number.NaN),
        "Cannot encode uint32: Expected an integer",
      );
      assert.strictEqual(yield* refused(Abi.uint48, 1n), "Cannot encode uint48: Expected number");
      assert.strictEqual(yield* Abi.encode(Abi.uint48, 2 ** 48 - 1), words("ffffffffffff"));
      assert.strictEqual(yield* Abi.encode(Abi.int8, -1), words("ff".repeat(32)));
    }),
  );

  it.effect("a wider integer: a bigint, in range", () =>
    Effect.gen(function* () {
      assert.strictEqual(
        yield* refused(Abi.uint56, 2n ** 56n),
        `Cannot encode uint56: ${2n ** 56n} does not fit in uint56`,
      );
      assert.strictEqual(
        yield* refused(Abi.uint256, -1n),
        "Cannot encode uint256: -1 does not fit in uint256",
      );
      assert.include(yield* refused(Abi.int256, 2n ** 255n), "does not fit in int256");
      assert.strictEqual(yield* refused(Abi.uint256, 1), "Cannot encode uint256: Expected bigint");
      assert.strictEqual(yield* Abi.encode(Abi.int256, -(2n ** 255n)), words(left("80")));
    }),
  );

  it.effect("an array of a fixed length: that many items", () =>
    Effect.gen(function* () {
      const Pair = Abi.array(Abi.uint8, 2);
      assert.strictEqual(
        yield* refused(Pair, [1]),
        "Cannot encode uint8[2]: Expected a value with a length of 2",
      );
      assert.include(yield* refused(Pair, [1, 2, 3]), "Expected a value with a length of 2");
      assert.strictEqual(
        yield* refused(Pair, [1, 256]),
        "Cannot encode uint8[2]: 256 does not fit in uint8\n  at [1]",
      );
      assert.strictEqual(yield* Abi.encode(Pair, [1, 2]), words("1", "2"));
      // any number of items when no length is said
      assert.strictEqual(yield* Abi.encode(Abi.array(Abi.uint8), [1]), words("20", "1", "1"));
      assert.include(yield* refused(Abi.array(Abi.uint8), { length: 1 }), "Expected array");
    }),
  );

  it.effect("a tuple: one value per component", () =>
    Effect.gen(function* () {
      const Pair = Abi.tuple([Abi.uint8, Abi.bool]);
      assert.include(
        yield* refused(Pair, [1]),
        "Cannot encode (uint8,bool): Missing key\n  at [1]",
      );
      assert.strictEqual(
        yield* refused(Pair, [1, true, 2]),
        "Cannot encode (uint8,bool): Expected no excess property\n  at [2]",
      );
      assert.strictEqual(yield* Abi.encode(Pair, [1, true]), words("1", "1"));
    }),
  );

  it.effect("a struct: every field", () =>
    Effect.gen(function* () {
      const Pair = Abi.struct({ count: Abi.uint8, done: Abi.bool });
      assert.strictEqual(
        yield* refused(Pair, { count: 1 }),
        'Cannot encode (uint8,bool): Missing key\n  at ["done"]',
      );
      // a key that is there and holds nothing has a value of the wrong type
      assert.strictEqual(
        yield* refused(Pair, { count: 1, done: undefined }),
        'Cannot encode (uint8,bool): Expected boolean\n  at ["done"]',
      );
      // an object, never a list: the fields are read by name
      assert.strictEqual(
        yield* refused(Pair, [1, true]),
        "Cannot encode (uint8,bool): Expected object",
      );
      assert.strictEqual(yield* refused(Pair, null), "Cannot encode (uint8,bool): Expected object");
      assert.strictEqual(yield* Abi.encode(Pair, { count: 1, done: true }), words("1", "1"));
    }),
  );

  it.effect("says where the value is, however deep", () =>
    Effect.gen(function* () {
      const Book = Abi.struct({ orders: Abi.array(Abi.tuple([Abi.address, Abi.uint128])) });
      const message = yield* refused(Book, {
        orders: [
          [address, 1n],
          [address, -1n],
        ],
      });
      assert.strictEqual(
        message,
        'Cannot encode ((address,uint128)[]): -1 does not fit in uint128\n  at ["orders"][1][1]',
      );
    }),
  );

  it.effect("what is not a Solidity type encodes and decodes nothing", () =>
    Effect.gen(function* () {
      const expected = "Not a Solidity type: a type is built from the types of Abi";
      // a Schema is no type of `Abi`
      assert.strictEqual(yield* refused(Schema.BigInt as never, 1n), expected);
      assert.strictEqual(yield* refused(Abi.array(Schema.String as never), ["a"]), expected);
      assert.strictEqual(
        yield* refused(Abi.tuple([Abi.bool, Schema.Array(Schema.Boolean) as never]), [true, []]),
        expected,
      );
      assert.strictEqual(
        yield* refused(Abi.struct({ a: Schema.Number as never }), { a: 1 }),
        expected,
      );
      assert.strictEqual(yield* refused(undefined as never, 1n), expected);
      const decoding = yield* Effect.flip(
        Abi.decode(Schema.BigInt as never, words("1")) as Effect.Effect<never, AbiError>,
      );
      assert.strictEqual(decoding.message, expected);
    }),
  );

  it.effect("a definition Solidity has no type for is refused at its first use, never thrown", () =>
    Effect.gen(function* () {
      assert.strictEqual(
        yield* refused(Abi.array(Abi.bool, 0), []),
        "An array of a fixed length has one item or more: 0 is no length",
      );
      assert.include(yield* refused(Abi.array(Abi.bool, 1.5), [true]), "1.5 is no length");
      assert.strictEqual(yield* refused(Abi.tuple([]), []), "A tuple has one component or more");
      // and so is what is built on it
      assert.include(yield* refused(Abi.array(Abi.array(Abi.bool, 0)), [[]]), "0 is no length");
    }),
  );

  it("the arguments of a call: as many as its types, and which one is refused", () => {
    const types = [Abi.address, Abi.uint256];
    const message = (values: ReadonlyArray<unknown>) =>
      (Result.getOrThrow(Result.flip(encodeParameters(types, values))) as AbiError).message;
    assert.strictEqual(message([address]), "(address,uint256) takes 2 values, not 1");
    assert.strictEqual(
      message([address, -5n]),
      "Cannot encode uint256, the second of (address,uint256): -5 does not fit in uint256",
    );
  });

  it("the place of a value is a word up to the tenth, and a number after it", () => {
    const refusedAt = (index: number) => {
      const values = Array.from({ length: 12 }, (_, at) => at !== index);
      const types = values.map(() => Abi.bool);
      const given = values.map((right) => (right ? true : "no"));
      return (Result.getOrThrow(Result.flip(encodeParameters(types, given))) as AbiError).message;
    };
    assert.include(refusedAt(0), "Cannot encode bool, the first of (bool,");
    assert.include(refusedAt(9), "Cannot encode bool, the tenth of (bool,");
    assert.include(refusedAt(10), "Cannot encode bool, number 11 of (bool,");
  });
});

describe("Abi.encodeResult", () => {
  it.effect("gives what Abi.encode gives, for one value and for several", () =>
    Effect.gen(function* () {
      const one = Abi.encodeResult(Abi.uint256, 1n);
      assert.deepStrictEqual(one, Result.succeed(yield* Abi.encode(Abi.uint256, 1n)));
      const several = Abi.encodeResult([Abi.uint8, Abi.string], [1, "one"]);
      assert.deepStrictEqual(
        several,
        Result.succeed(yield* Abi.encode([Abi.uint8, Abi.string], [1, "one"])),
      );
    }),
  );

  it.effect("fails with the same errors, the one of a type of your own included", () =>
    Effect.gen(function* () {
      const failure = yield* Effect.flip(Effect.fromResult(Abi.encodeResult(Abi.uint8, 256)));
      assert.strictEqual(failure._tag, "AbiError");
      assert.strictEqual(failure.message, "Cannot encode uint8: 256 does not fit in uint8");
      const Even = Abi.uint256.pipe(
        Abi.mapOrFail({
          decode: (value: bigint) => Result.succeed(value),
          encode: (value: bigint) =>
            value % 2n === 0n ? Result.succeed(value) : Result.fail("odd" as const),
        }),
      );
      assert.strictEqual(Result.getOrThrow(Result.flip(Abi.encodeResult(Even, 3n))), "odd");
      assert.strictEqual(Result.getOrThrow(Result.flip(Abi.encodeResult([Even], [3n]))), "odd");
    }),
  );
});

describe("Abi.decodeResult and Abi.encodePackedResult", () => {
  const Odd = Abi.uint8.pipe(
    Abi.mapOrFail({
      decode: (value: number) =>
        value % 2 === 1 ? Result.succeed(value) : Result.fail("even" as const),
      encode: (value: number) =>
        value % 2 === 1 ? Result.succeed(value) : Result.fail("even" as const),
    }),
  );

  it.effect("give what the effects give, for one value and for several", () =>
    Effect.gen(function* () {
      const types = [Abi.uint8, Abi.string] as const;
      const data = yield* Abi.encode(types, [1, "one"]);
      const several: Result.Result<readonly [number, string], AbiError> = Abi.decodeResult(
        types,
        data,
      );
      assert.deepStrictEqual(several, Result.succeed(yield* Abi.decode(types, data)));
      const text = yield* Abi.encode(Abi.string, "one");
      const one: Result.Result<string, AbiError> = Abi.decodeResult(Abi.string, text);
      assert.deepStrictEqual(one, Result.succeed("one"));
      assert.deepStrictEqual(
        Abi.encodePackedResult(types, [1, "one"]),
        Result.succeed(yield* Abi.encodePacked(types, [1, "one"])),
      );
    }),
  );

  it("fail with the same errors, the one of a type of your own included", () => {
    const why = <E>(result: Result.Result<unknown, E>) => Result.getOrThrow(Result.flip(result));
    const two: Hex.Hex = `0x${"2".padStart(64, "0")}`;
    assert.instanceOf(why(Abi.decodeResult(Abi.bool, two)), AbiError);
    assert.instanceOf(why(Abi.decodeResult(Abi.bool, "0x0")), AbiError);
    assert.instanceOf(why(Abi.encodePackedResult([Abi.uint8], [256])), AbiError);
    assert.strictEqual(why(Abi.decodeResult(Odd, two)), "even");
    assert.strictEqual(why(Abi.decodeResult([Odd], two)), "even");
    assert.strictEqual(why(Abi.encodePackedResult([Odd], [2])), "even");
  });
});
