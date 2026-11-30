import { assert, describe, it } from "@effect/vitest";
import { Result, Schema, SchemaGetter } from "effect";
import { Abi } from "../../src/index.ts";
import { layoutOf } from "../../src/abi/Type.ts";
import { encodeParameters, signatureOf } from "../../src/abi/codec/parameters.ts";

/** What a layout says of how a type is written: its signature, and its place among the heads. */
const written = (type: Abi.Type<any>) => {
  const { signature, dynamic, headSize } = layoutOf(type);
  return [signature, dynamic ? "dynamic" : "static", headSize];
};

describe("the layout of a type", () => {
  it("an elementary type is one word, but bytes and string", () => {
    assert.deepStrictEqual(written(Abi.address), ["address", "static", 32]);
    assert.deepStrictEqual(written(Abi.bool), ["bool", "static", 32]);
    assert.deepStrictEqual(written(Abi.uint8), ["uint8", "static", 32]);
    assert.deepStrictEqual(written(Abi.int256), ["int256", "static", 32]);
    assert.deepStrictEqual(written(Abi.bytes32), ["bytes32", "static", 32]);
    // a dynamic value is an offset among the heads
    assert.deepStrictEqual(written(Abi.bytes), ["bytes", "dynamic", 32]);
    assert.deepStrictEqual(written(Abi.string), ["string", "dynamic", 32]);
  });

  it("every size of integer and of fixed bytes is a type", () => {
    const types = Abi as unknown as Record<string, Abi.Type<unknown>>;
    for (let size = 1; size <= 32; size++) {
      for (const name of [`uint${size * 8}`, `int${size * 8}`, `bytes${size}`]) {
        assert.strictEqual(layoutOf(types[name]!).signature, name);
      }
    }
    assert.isUndefined(types["uint7"]);
    assert.isUndefined(types["bytes33"]);
  });

  it("an array is static when its length is fixed and its items are", () => {
    assert.deepStrictEqual(written(Abi.array(Abi.uint8)), ["uint8[]", "dynamic", 32]);
    assert.deepStrictEqual(written(Abi.array(Abi.uint8, 3)), ["uint8[3]", "static", 96]);
    assert.deepStrictEqual(written(Abi.array(Abi.string, 3)), ["string[3]", "dynamic", 32]);
    assert.deepStrictEqual(written(Abi.array(Abi.array(Abi.bool, 2), 2)), [
      "bool[2][2]",
      "static",
      128,
    ]);
    assert.deepStrictEqual(written(Abi.array(Abi.array(Abi.bool), 2)), [
      "bool[][2]",
      "dynamic",
      32,
    ]);
  });

  it("a tuple and a struct are static when all they hold is", () => {
    const Pair = Abi.tuple([Abi.address, Abi.array(Abi.uint8, 2)]);
    assert.deepStrictEqual(written(Pair), ["(address,uint8[2])", "static", 96]);
    const Named = Abi.struct({ pair: Pair, note: Abi.string });
    assert.deepStrictEqual(written(Named), ["((address,uint8[2]),string)", "dynamic", 32]);
    assert.deepStrictEqual(
      layoutOf(Named).components?.map(({ name, layout }) => [name, layout.signature]),
      [
        ["pair", "(address,uint8[2])"],
        ["note", "string"],
      ],
    );
    assert.deepStrictEqual(
      layoutOf(Pair).components?.map(({ name }) => name),
      [undefined, undefined],
    );
  });

  it("a schema that is no Solidity type has a layout that says so", () => {
    for (const type of [Schema.String, Schema.Array(Abi.bool), Schema.NullOr(Abi.bool), null]) {
      const layout = layoutOf(type as never);
      assert.strictEqual(layout.kind, "invalid");
      assert.include(layout.kind === "invalid" ? layout.reason : "", "Not a Solidity type");
    }
  });

  it("the types of a call are signed as a tuple of them", () => {
    assert.strictEqual(signatureOf([]), "()");
    assert.strictEqual(signatureOf([Abi.address, Abi.uint256]), "(address,uint256)");
    const Order = Abi.struct({ maker: Abi.address, amounts: Abi.array(Abi.uint128, 2) });
    assert.strictEqual(
      signatureOf([Abi.array(Order), Abi.bytes]),
      "((address,uint128[2])[],bytes)",
    );
  });
});

describe("a type as a schema", () => {
  it("accepts and refuses the values encoding does", () => {
    assert.isTrue(Schema.is(Abi.uint8)(255));
    assert.isFalse(Schema.is(Abi.uint8)(256));
    assert.isTrue(Schema.is(Abi.bytes2)("0xabcd"));
    assert.isFalse(Schema.is(Abi.bytes2)("0xab"));
    assert.isTrue(Schema.is(Abi.array(Abi.bool, 1))([true]));
    assert.isFalse(Schema.is(Abi.array(Abi.bool, 1))([]));
  });

  it("decodes the plain value: an integer of 48 bits or fewer is stored as a bigint", () => {
    assert.strictEqual(Schema.decodeUnknownSync(Abi.uint32)(7n), 7);
    assert.strictEqual(Schema.encodeUnknownSync(Abi.uint32)(7), 7n);
    assert.strictEqual(Schema.decodeUnknownSync(Abi.uint256)(7n), 7n);
  });
});

// A layout is read from the schema that encodes the values, so one rebuilt
// from a type is laid out as what it now holds, or is no type at all.
describe("a schema rebuilt from a type", () => {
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
  const Payment = Abi.struct({ fee: Abi.uint24, amount: WeiType });

  it("its type side alone is no Solidity type: it encodes to what the ABI does not store", () => {
    assert.strictEqual(layoutOf(Payment).signature, "(uint24,uint256)");
    const typeSide = Schema.toType(Payment);
    assert.strictEqual(layoutOf(typeSide as never).kind, "invalid");
    const refused = encodeParameters([typeSide as never], [{ fee: 1, amount: new Wei(1n) }]);
    assert.include(Result.getOrThrow(Result.flip(refused)).message, "Not a Solidity type");
  });

  it("its encoded side is the same type, of the plain values, and checks them as much", () => {
    const encodedSide = Schema.toEncoded(Payment);
    assert.strictEqual(layoutOf(encodedSide).signature, "(uint24,uint256)");
    const bytes = Result.getOrThrow(encodeParameters([encodedSide], [{ fee: 3000n, amount: 7n }]));
    assert.deepStrictEqual(
      bytes,
      Result.getOrThrow(encodeParameters([Payment], [{ fee: 3000, amount: new Wei(7n) }])),
    );
    const large = encodeParameters([encodedSide], [{ fee: 2n ** 24n, amount: 7n }]);
    assert.include(Result.getOrThrow(Result.flip(large)).message, "does not fit in uint24");
  });

  it("a struct with a field that may be absent is no Solidity type", () => {
    const Loose = Schema.Struct({ fee: Schema.optionalKey(Abi.uint24) });
    assert.strictEqual(layoutOf(Loose as never).kind, "invalid");
    const marked = Abi.struct({ fee: Schema.optionalKey(Abi.uint24) as never });
    const layout = layoutOf(marked);
    assert.include(layout.kind === "invalid" ? layout.reason : "", "never absent");
  });
});
