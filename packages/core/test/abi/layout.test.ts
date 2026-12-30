import { assert, describe, it } from "@effect/vitest";
import { Result, Schema } from "effect";
import { Abi } from "../../src/index.ts";
import { layoutOf } from "../../src/abi/Type.ts";
import { encodeParameters, signatureOf } from "../../src/abi/codec/parameters.ts";
import type { AbiError } from "../../src/errors/AbiError.ts";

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
    for (const type of [
      Schema.String,
      Schema.Array(Schema.Boolean),
      Schema.NullOr(Schema.Boolean),
      null,
    ]) {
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

describe("the Schema of a type", () => {
  it("accepts and refuses the values encoding does", () => {
    assert.isTrue(Schema.is(Abi.schema(Abi.uint8))(255));
    assert.isFalse(Schema.is(Abi.schema(Abi.uint8))(256));
    assert.isTrue(Schema.is(Abi.schema(Abi.bytes2))("0xabcd"));
    assert.isFalse(Schema.is(Abi.schema(Abi.bytes2))("0xab"));
    assert.isTrue(Schema.is(Abi.schema(Abi.array(Abi.bool, 1)))([true]));
    assert.isFalse(Schema.is(Abi.schema(Abi.array(Abi.bool, 1)))([]));
  });

  it("decodes the plain value: an integer of 48 bits or fewer is stored as a bigint", () => {
    assert.strictEqual(Schema.decodeUnknownSync(Abi.schema(Abi.uint32))(7n), 7);
    assert.strictEqual(Schema.encodeUnknownSync(Abi.schema(Abi.uint32))(7), 7n);
    assert.strictEqual(Schema.decodeUnknownSync(Abi.schema(Abi.uint256))(7n), 7n);
  });

  // A server that describes its input with a JSON Schema refuses there what `Abi` refuses.
  it("a JSON Schema has the pattern of an address and of bytes", () => {
    const documentOf = (type: Abi.Type<any>) =>
      Schema.toJsonSchemaDocument(Abi.schema(type)).schema;
    assert.deepInclude(documentOf(Abi.address), { pattern: "^0x[0-9a-f]{40}$" });
    assert.deepInclude(documentOf(Abi.bytes4), { pattern: "^0x[0-9a-fA-F]{8}$" });
    assert.deepInclude(documentOf(Abi.bytes), { pattern: "^0x(?:[0-9a-fA-F]{2})*$" });
  });

  it("a JSON Schema has the bounds of a number", () => {
    const documentOf = (type: Abi.Type<number>) =>
      JSON.stringify(Schema.toJsonSchemaDocument(Schema.toType(Abi.schema(type))).schema);
    assert.include(documentOf(Abi.uint8), '"minimum":0,"maximum":255');
    assert.include(documentOf(Abi.int16), '"minimum":-32768,"maximum":32767');
  });

  it("is the same Schema each time it is asked for", () => {
    assert.strictEqual(Abi.schema(Abi.uint8), Abi.schema(Abi.uint8));
  });
});

// A type of a Schema is laid out as the type at the encoded end of the Schema, and its values
// go through the Schema: what the Schema encodes to has to be a plain value of that type.
describe("a type of a Schema rebuilt from the Schema of a type", () => {
  class Wei {
    readonly value: bigint;
    constructor(value: bigint) {
      this.value = value;
    }
  }
  const WeiType = Abi.uint256.pipe(
    Abi.map({ decode: (value: bigint) => new Wei(value), encode: (wei: Wei) => wei.value }),
  );
  const Payment = Abi.struct({ fee: Abi.uint24, amount: WeiType });

  it("its type side alone encodes nothing: it encodes to what the ABI does not store", () => {
    const typeSide = Abi.fromSchema(Schema.toType(Abi.schema(Payment)));
    const refused = encodeParameters([typeSide], [{ fee: 1, amount: new Wei(1n) }]);
    assert.include(
      (Result.getOrThrow(Result.flip(refused)) as AbiError).message,
      "The Schema does not encode to a plain value of (uint24,uint256)",
    );
  });

  it("its encoded side is the same type, of the plain values, and checks them as much", () => {
    const encodedSide = Abi.fromSchema(Schema.toEncoded(Abi.schema(Payment)));
    assert.strictEqual(layoutOf(encodedSide).signature, "(uint24,uint256)");
    const bytes = Result.getOrThrow(encodeParameters([encodedSide], [{ fee: 3000n, amount: 7n }]));
    assert.deepStrictEqual(
      bytes,
      Result.getOrThrow(encodeParameters([Payment], [{ fee: 3000, amount: new Wei(7n) }])),
    );
    const large = encodeParameters([encodedSide], [{ fee: 2n ** 24n, amount: 7n }]);
    assert.include(
      (Result.getOrThrow(Result.flip(large)) as AbiError).message,
      "does not fit in uint24",
    );
  });

  it("a struct with a field that may be absent is no Solidity type", () => {
    const Loose = Schema.Struct({ fee: Schema.optionalKey(Abi.schema(Abi.uint24)) });
    assert.strictEqual(layoutOf(Abi.fromSchema(Loose)).kind, "invalid");
    const marked = Abi.struct({ fee: Schema.optionalKey(Abi.schema(Abi.uint24)) as never });
    const layout = layoutOf(marked);
    assert.include(layout.kind === "invalid" ? layout.reason : "", "Not a Solidity type");
  });
});
