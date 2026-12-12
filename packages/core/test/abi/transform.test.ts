import { assert, describe, it } from "@effect/vitest";
import { type Brand, Cause, Data, Effect, Exit, Result, Schema, SchemaGetter } from "effect";
import { Abi } from "../../src/index.ts";
import { layoutOf } from "../../src/abi/Type.ts";

const word = (digits: string) => `0x${digits.padStart(64, "0")}` as const;

/** An amount that cannot be taken for another number: a brand, which is Schema's. */
type Amount = bigint & Brand.Brand<"Amount">;
const Amount = Abi.uint256.pipe(Abi.schema, Schema.brand("Amount"), Abi.fromSchema);
const amount = 1_500_000n as Amount;

/** An amount with its own class: what a map decodes to. */
class Wei {
  readonly value: bigint;
  constructor(value: bigint) {
    this.value = value;
  }
}
const WeiType = Abi.uint256.pipe(
  Abi.map({ decode: (value: bigint) => new Wei(value), encode: (wei: Wei) => wei.value }),
);

/** A share of a hundred: what is more fails, with an error of its own. */
class OverHundred extends Data.TaggedError("OverHundred")<{ readonly value: number }> {}
const Percent = Abi.uint8.pipe(
  Abi.mapOrFail({
    decode: (value: number) =>
      value > 100 ? Result.fail(new OverHundred({ value })) : Result.succeed(value / 100),
    encode: (share: number) =>
      share > 1
        ? Result.fail(new OverHundred({ value: Math.round(share * 100) }))
        : Result.succeed(Math.round(share * 100)),
  }),
);

/** The defect an effect died of. */
const defectOf = <A, E>(exit: Exit.Exit<A, E>): unknown =>
  Exit.isFailure(exit) && Cause.hasDies(exit.cause) ? Cause.squash(exit.cause) : undefined;

// The contract every other part is built on: a type built on a type of `Abi`
// is still a Solidity type.
describe("a type of one's own", () => {
  it("keeps the layout of the type it is stored as", () => {
    const uint256 = layoutOf(Abi.uint256);
    assert.strictEqual(uint256.signature, "uint256");
    assert.strictEqual(layoutOf(Amount), uint256);
    assert.strictEqual(layoutOf(WeiType), uint256);
    assert.strictEqual(layoutOf(Percent), layoutOf(Abi.uint8));
    const positive = Abi.schema(Abi.uint256).check(Schema.isGreaterThanBigInt(0n));
    assert.strictEqual(layoutOf(Abi.fromSchema(positive)), uint256);
    // a map of a map
    const text = WeiType.pipe(
      Abi.map({ decode: (wei: Wei) => String(wei.value), encode: (text) => new Wei(BigInt(text)) }),
    );
    assert.strictEqual(layoutOf(text), uint256);
  });

  it.effect("encodes and decodes as that type, to its own type", () =>
    Effect.gen(function* () {
      const data = yield* Abi.encode(Amount, amount);
      assert.strictEqual(data, yield* Abi.encode(Abi.uint256, 1_500_000n));
      assert.strictEqual(yield* Abi.decode(Amount, data), amount);

      assert.strictEqual(yield* Abi.encode(WeiType, new Wei(255n)), word("ff"));
      const wei = yield* Abi.decode(WeiType, word("ff"));
      assert.instanceOf(wei, Wei);
      assert.strictEqual(wei.value, 255n);

      assert.strictEqual(yield* Abi.encode(Percent, 0.25), word("19"));
      assert.strictEqual(yield* Abi.decode(Percent, word("19")), 0.25);
    }),
  );

  it.effect("is a type inside a struct, a tuple and an array", () =>
    Effect.gen(function* () {
      const Transfer = Abi.struct({ to: Abi.address, amounts: Abi.array(WeiType) });
      const Pair = Abi.tuple([Amount, Transfer]);
      assert.strictEqual(layoutOf(Pair).signature, "(uint256,(address,uint256[]))");
      const to = "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2" as never;
      const value = [amount, { to, amounts: [new Wei(1n), new Wei(2n)] }] as const;
      const data = yield* Abi.encode(Pair, value);
      const plain = Abi.tuple([
        Abi.uint256,
        Abi.struct({ to: Abi.address, a: Abi.array(Abi.uint256) }),
      ]);
      assert.strictEqual(data, yield* Abi.encode(plain, [amount, { to, a: [1n, 2n] }]));
      assert.deepStrictEqual(yield* Abi.decode(Pair, data), value);
    }),
  );

  it.effect("still refuses what the type it is stored as refuses", () =>
    Effect.gen(function* () {
      const negative = yield* Effect.flip(Abi.encode(WeiType, new Wei(-1n)));
      assert.strictEqual(negative._tag, "AbiError");
      assert.strictEqual(negative.message, "Cannot encode uint256: -1 does not fit in uint256");
    }),
  );
});

describe("Abi.map", () => {
  it.effect("a function that throws is a defect, never an AbiError", () =>
    Effect.gen(function* () {
      const Throwing = Abi.uint256.pipe(
        Abi.map({
          decode: (value: bigint): bigint => {
            throw new Error(`no ${value}`);
          },
          encode: (value: bigint): bigint => {
            throw new Error(`no ${value}`);
          },
        }),
      );
      const encoding = defectOf(yield* Effect.exit(Abi.encode(Throwing, 1n)));
      assert.strictEqual((encoding as Error).message, "no 1");
      const decoding = defectOf(yield* Effect.exit(Abi.decode(Throwing, word("2"))));
      assert.strictEqual((decoding as Error).message, "no 2");
      // inside a struct too: nothing is caught on the way
      const inside = yield* Effect.exit(Abi.encode(Abi.struct({ a: Throwing }), { a: 3n }));
      assert.strictEqual((defectOf(inside) as Error).message, "no 3");
    }),
  );
});

describe("Abi.mapOrFail", () => {
  it.effect("fails with the error of its function, next to AbiError and not inside it", () =>
    Effect.gen(function* () {
      const encoding = yield* Effect.flip(Abi.encode(Percent, 1.5));
      assert.instanceOf(encoding, OverHundred);
      assert.deepStrictEqual(encoding, new OverHundred({ value: 150 }));
      const decoding = yield* Effect.flip(Abi.decode(Percent, word("c8")));
      assert.deepStrictEqual(decoding, new OverHundred({ value: 200 }));
      // caught by its tag
      const caught = yield* Abi.encode(Percent, 2).pipe(
        Effect.catchTag("OverHundred", (error) => Effect.succeed(error.value)),
      );
      assert.strictEqual(caught, 200);
      // what the type it is stored as refuses is still an AbiError
      const refused = yield* Effect.flip(Abi.decode(Percent, word("100")));
      assert.strictEqual(refused._tag, "AbiError");
    }),
  );

  it.effect("fails with it from inside a struct, an array or a tuple, as it is", () =>
    Effect.gen(function* () {
      const Fees = Abi.struct({
        owner: Abi.address,
        fees: Abi.array(Abi.tuple([Abi.bool, Percent])),
      });
      const owner = "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2" as never;
      const failure = yield* Effect.flip(
        Abi.encode(Fees, {
          owner,
          fees: [
            [true, 0.5],
            [false, 3],
          ],
        }),
      );
      assert.deepStrictEqual(failure, new OverHundred({ value: 300 }));
      const data = yield* Abi.encode(
        Abi.struct({ owner: Abi.address, fees: Abi.array(Abi.tuple([Abi.bool, Abi.uint8])) }),
        {
          owner,
          fees: [[true, 101]],
        },
      );
      assert.deepStrictEqual(
        yield* Effect.flip(Abi.decode(Fees, data)),
        new OverHundred({ value: 101 }),
      );
    }),
  );

  it("its Schema refuses what it fails on, with the error's message", () => {
    const schema = Abi.schema(Percent);
    assert.strictEqual(Schema.decodeUnknownSync(schema)(25n), 0.25);
    assert.isTrue(Exit.isFailure(Schema.decodeUnknownExit(schema)(200n)));
    assert.isTrue(Exit.isFailure(Schema.encodeUnknownExit(schema)(2)));
  });
});

describe("Abi.fromSchema", () => {
  it.effect("adds the Schema's checks, on the way in and on the way out", () =>
    Effect.gen(function* () {
      const Positive = Abi.fromSchema(
        Abi.schema(Abi.uint256).check(Schema.isGreaterThanBigInt(0n)),
      );
      assert.strictEqual(yield* Abi.encode(Positive, 1n), word("1"));
      const encoding = yield* Effect.flip(Abi.encode(Positive, 0n));
      assert.include(encoding.message, "Cannot encode uint256: Expected a value greater than 0");
      const decoding = yield* Effect.flip(Abi.decode(Positive, word("0")));
      assert.include(decoding.message, "Cannot decode uint256: Expected a value greater than 0");
    }),
  );

  it.effect("fails as a value when its transformation throws: Schema catches it", () =>
    Effect.gen(function* () {
      const Throwing = Abi.uint256.pipe(
        Abi.schema,
        Schema.decodeTo(Schema.BigInt, {
          decode: SchemaGetter.transform((value: bigint): bigint => {
            throw new Error(`no ${value}`);
          }),
          encode: SchemaGetter.transform((value: bigint): bigint => {
            throw new Error(`no ${value}`);
          }),
        }),
        Abi.fromSchema,
      );
      const encoding = yield* Effect.flip(Abi.encode(Throwing, 1n));
      assert.strictEqual(encoding.message, "Cannot encode uint256: no 1");
      const decoding = yield* Effect.flip(Abi.decode(Throwing, word("2")));
      assert.strictEqual(decoding.message, "Cannot decode uint256: no 2");
    }),
  );

  it.effect("fails as a value when its transformation waits: a codec is synchronous", () =>
    Effect.gen(function* () {
      const later = SchemaGetter.transformEffect((value: bigint) =>
        Effect.promise(() => Promise.resolve(value)),
      );
      const Waiting = Abi.uint256.pipe(
        Abi.schema,
        Schema.decodeTo(Schema.BigInt, { decode: later, encode: later }),
        Abi.fromSchema,
      );
      const encoding = yield* Effect.flip(Abi.encode(Waiting, 1n));
      assert.strictEqual(encoding._tag, "AbiError");
      assert.include(encoding.message, "Cannot encode uint256: ");
      const decoding = yield* Effect.flip(Abi.decode(Waiting, word("1")));
      assert.include(decoding.message, "Cannot decode uint256: ");
    }),
  );

  it("a Schema built on no type of Abi is no Solidity type", () => {
    const layout = layoutOf(Abi.fromSchema(Schema.BigInt));
    assert.strictEqual(layout.kind, "invalid");
  });
});
