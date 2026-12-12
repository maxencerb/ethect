import { assert, describe, it } from "@effect/vitest";
import { Cause, Effect, Exit, Result, Schema } from "effect";
import { Abi, Hex } from "../../src/index.ts";
import { decodeParameters, encodeParameters, type Failed } from "../../src/abi/codec/parameters.ts";
import { Failure } from "../../src/abi/Type.ts";
import { typeAndValue } from "./generated.ts";

/**
 * The same type through its Schema: `Abi.schema`, then `Abi.fromSchema`. Every value goes
 * through the Schema both ways, so what it gives is what the Schema gives.
 */
const viaSchema = <T>(type: Abi.Type<T>): Abi.Type<T> => Abi.fromSchema(Abi.schema(type));

/** What a result is, success or failure, as one value to compare. */
const outcome = <A>(result: Result.Result<A, Failed>) =>
  Result.isSuccess(result)
    ? { value: result.success }
    : {
        failure: result.failure instanceof Failure ? result.failure.error : result.failure.message,
      };

const encoded = (type: Abi.Type<any>, value: unknown) =>
  outcome(Result.map(encodeParameters([type], [value]), Hex.fromBytes));

const decoded = (type: Abi.Type<any>, bytes: Uint8Array) =>
  outcome(decodeParameters([type], bytes));

const address = "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2";

describe("a type of Abi and its Schema agree", () => {
  it.prop(
    "for types and values made up at random",
    [typeAndValue],
    ([{ type, value }]) => {
      const twin = viaSchema(type);
      const bytes = encoded(type, value);
      assert.deepStrictEqual(bytes, encoded(twin, value));
      const data = Result.getOrThrow(Hex.toBytesResult((bytes as { value: string }).value));
      assert.deepStrictEqual(decoded(type, data), decoded(twin, data));
    },
    { arbitrary: { runs: 300 } },
  );

  it.prop(
    "for a value of another type, which it may refuse",
    [typeAndValue, typeAndValue],
    ([{ type }, other]) => {
      assert.deepStrictEqual(encoded(type, other.value), encoded(viaSchema(type), other.value));
      // the bytes of the other value, read as this type
      const data = Result.getOrThrow(encodeParameters([other.type], [other.value]));
      assert.deepStrictEqual(decoded(type, data), decoded(viaSchema(type), data));
    },
    { arbitrary: { runs: 500 } },
  );

  it("for values each condition of a type refuses", () => {
    const cases: ReadonlyArray<readonly [Abi.Type<any>, ReadonlyArray<unknown>]> = [
      [Abi.address, [address.toUpperCase(), `0X${address.slice(2)}`, address.slice(0, 41), 1n]],
      [Abi.bytes, ["0x", "0xAbCd", "0xabc", "0Xab", "ab", "0xgg", 1]],
      [Abi.bytes2, ["0xabcd", "0xABCD", "0xabc", "0xabcdef", "0Xabcd", null]],
      [Abi.bool, [true, false, 0, "true"]],
      [Abi.string, ["", "text", 1, undefined]],
      [Abi.uint8, [0, 255, 256, -1, 1.5, Number.NaN, Infinity, -0, 1n, "1"]],
      [Abi.int48, [-(2 ** 47), 2 ** 47 - 1, 2 ** 47, -(2 ** 47) - 1]],
      [Abi.uint256, [0n, 2n ** 256n - 1n, 2n ** 256n, -1n, 1]],
      [Abi.int256, [-(2n ** 255n), 2n ** 255n - 1n, 2n ** 255n]],
      [Abi.tuple([Abi.uint8, Abi.bool]), [[1, true], [1], [1, true, 2], { 0: 1, 1: true }]],
      [
        Abi.struct({ a: Abi.uint8, toString: Abi.bool }),
        [
          { a: 1, toString: true },
          { a: 1 },
          { a: 1, toString: true, b: 2 },
          [1, true],
          null,
          Object.create({ a: 1, toString: true }),
        ],
      ],
      [Abi.array(Abi.uint8, 2), [[1, 2], [1], [1, 2, 3], [1, 256], "12"]],
      // with a hole, and a list that is no array
      [
        Abi.array(Abi.uint8),
        [[], [1, 2, 3], [1, -1], Array.from({ length: 2 }), new Uint8Array(2)],
      ],
    ];
    for (const [type, values] of cases) {
      for (const value of values) {
        assert.deepStrictEqual(encoded(type, value), encoded(viaSchema(type), value));
      }
    }
  });
});

describe("a type built on the types of Abi", () => {
  it.effect("a check of the program's is made, inside a struct as alone", () =>
    Effect.gen(function* () {
      const positive = Abi.fromSchema(
        Abi.schema(Abi.uint256).check(Schema.isGreaterThanBigInt(0n)),
      );
      const refused = yield* Effect.flip(Abi.encode(positive, 0n));
      assert.strictEqual(
        refused.message,
        "Cannot encode uint256: Expected a value greater than 0n",
      );
      const Order = Abi.struct({ maker: Abi.address, amount: positive });
      const inside = yield* Effect.flip(Abi.encode(Order, { maker: address, amount: 0n } as never));
      assert.include(inside.message, "Expected a value greater than 0");
      const zero = yield* Abi.encode(Abi.uint256, 0n);
      assert.include((yield* Effect.flip(Abi.decode(positive, zero))).message, "greater than 0");
    }),
  );

  it.effect("a class is decoded to an instance of it, also as a field", () =>
    Effect.gen(function* () {
      class Position extends Abi.Class<Position>("Position")({ tick: Abi.int24 }) {}
      const Holder = Abi.struct({ position: Position, id: Abi.uint8 });
      const data = yield* Abi.encode(Holder, { position: new Position({ tick: -3 }), id: 7 });
      const holder = yield* Abi.decode(Holder, data);
      assert.instanceOf(holder.position, Position);
      assert.strictEqual(holder.position.tick, -3);
      assert.strictEqual(holder.id, 7);
    }),
  );

  it.effect("an integer of 48 bits or fewer is a number at any depth", () =>
    Effect.gen(function* () {
      const type = Abi.array(
        Abi.tuple([Abi.struct({ tick: Abi.int24, big: Abi.uint64 }), Abi.uint8]),
      );
      const value = [[{ tick: -8_388_608, big: 2n ** 63n }, 255]] as const;
      assert.deepStrictEqual(yield* Abi.decode(type, yield* Abi.encode(type, value)), value);
    }),
  );

  it.effect("a value read through a getter that throws is a defect, as everywhere in Effect", () =>
    Effect.gen(function* () {
      const value = Object.defineProperty({ tick: 1 }, "owner", {
        enumerable: true,
        get: () => {
          throw new Error("no owner");
        },
      });
      const Position = Abi.struct({ owner: Abi.address, tick: Abi.int24 });
      const exit = yield* Effect.exit(Abi.encode(Position, value as never));
      assert.isTrue(Exit.isFailure(exit) && Cause.hasDies(exit.cause));
      assert.strictEqual(
        (Cause.squash((exit as Exit.Failure<never, never>).cause) as Error).message,
        "no owner",
      );
    }),
  );
});
