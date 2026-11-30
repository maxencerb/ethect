import { assert, describe, it } from "@effect/vitest";
import { type Brand, Effect, Schema, SchemaGetter } from "effect";
import { Abi } from "../../src/index.ts";
import { layoutOf } from "../../src/abi/Type.ts";

const word = (digits: string) => `0x${digits.padStart(64, "0")}` as const;

/** An amount that cannot be taken for another number. */
type Amount = bigint & Brand.Brand<"Amount">;
const Amount = Abi.uint256.pipe(Schema.brand("Amount"));
const amount = 1_500_000n as Amount;

/** An amount with its own class: what a transformation decodes to. */
class Wei {
  readonly value: bigint;
  constructor(value: bigint) {
    this.value = value;
  }
}
const WeiType = Abi.uint256.pipe(
  Schema.decodeTo(Schema.instanceOf(Wei), {
    decode: SchemaGetter.transform((value: bigint) => new Wei(value)),
    encode: SchemaGetter.transform((wei: Wei) => wei.value),
  }),
);

// The contract every other part is built on: a type that went through a
// transformation of `Schema` is still a Solidity type.
describe("a transformed type", () => {
  it("keeps the layout of the type it is stored as", () => {
    const uint256 = layoutOf(Abi.uint256);
    assert.strictEqual(uint256.signature, "uint256");
    assert.strictEqual(layoutOf(Amount), uint256);
    assert.strictEqual(layoutOf(WeiType), uint256);
    assert.strictEqual(layoutOf(Abi.uint256.check(Schema.isGreaterThanBigInt(0n))), uint256);
    assert.strictEqual(layoutOf(Abi.uint256.annotate({ description: "wei" })), uint256);
    // a transformation of a transformation
    const text = WeiType.pipe(
      Schema.decodeTo(Schema.String, {
        decode: SchemaGetter.transform((wei: Wei) => String(wei.value)),
        encode: SchemaGetter.transform((text: string) => new Wei(BigInt(text))),
      }),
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

  it.effect("adds its own checks, on the way in and on the way out", () =>
    Effect.gen(function* () {
      const Positive = Abi.uint256.check(Schema.isGreaterThanBigInt(0n));
      assert.strictEqual(yield* Abi.encode(Positive, 1n), word("1"));
      const encoding = yield* Effect.flip(Abi.encode(Positive, 0n));
      assert.include(encoding.message, "Cannot encode uint256: Expected a value greater than 0");
      const decoding = yield* Effect.flip(Abi.decode(Positive, word("0")));
      assert.include(decoding.message, "Cannot decode uint256: Expected a value greater than 0");
    }),
  );

  it.effect("fails as a value when its transformation throws", () =>
    Effect.gen(function* () {
      const Throwing = Abi.uint256.pipe(
        Schema.decodeTo(Schema.BigInt, {
          decode: SchemaGetter.transform((value: bigint): bigint => {
            throw new Error(`no ${value}`);
          }),
          encode: SchemaGetter.transform((value: bigint): bigint => {
            throw new Error(`no ${value}`);
          }),
        }),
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
        Schema.decodeTo(Schema.BigInt, { decode: later, encode: later }),
      );
      const encoding = yield* Effect.flip(Abi.encode(Waiting, 1n));
      assert.strictEqual(encoding._tag, "AbiError");
      assert.include(encoding.message, "Cannot encode uint256: ");
      const decoding = yield* Effect.flip(Abi.decode(Waiting, word("1")));
      assert.include(decoding.message, "Cannot decode uint256: ");
    }),
  );
});
