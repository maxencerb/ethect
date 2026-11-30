import { assert, describe, it } from "@effect/vitest";
import { Effect, Schema, SchemaGetter } from "effect";
import { Abi, type Hex } from "../../src/index.ts";
import { layoutOf } from "../../src/abi/Type.ts";

const hash = `0x${"ab".repeat(32)}` as Hex.Hex;

/** A struct, and a struct as a class: both are stored in a topic as a hash. */
const Order = Abi.struct({ maker: Abi.address, amount: Abi.uint256 });
class Position extends Abi.Class<Position>("Position")({ shares: Abi.uint256 }) {}

const values: ReadonlyArray<readonly [string, Abi.Type<any>]> = [
  ["address", Abi.address],
  ["bool", Abi.bool],
  ["uint256", Abi.uint256],
  ["int24", Abi.int24],
  ["bytes4", Abi.bytes4],
  ["bytes32", Abi.bytes32],
];
const hashed: ReadonlyArray<readonly [string, Abi.Type<any>]> = [
  ["string", Abi.string],
  ["bytes", Abi.bytes],
  ["uint256[]", Abi.array(Abi.uint256)],
  ["address[2]", Abi.array(Abi.address, 2)],
  ["(address,bool)", Abi.tuple([Abi.address, Abi.bool])],
  ["(address,uint256)", Order],
  ["(uint256)", Position],
];

describe("Abi.indexed", () => {
  it.each(values)("%s is stored as it is: marked, it is the same type", (signature, type) => {
    const field = Abi.indexed(type);
    assert.isTrue(field.indexed);
    assert.isUndefined(field.hashed);
    assert.strictEqual(layoutOf(field), layoutOf(type));
    assert.strictEqual(layoutOf(field).signature, signature);
    assert.isFalse("indexed" in type);
  });

  it.each(hashed)("%s is stored as its hash: marked so, it is the hash", (_, type) => {
    const field = Abi.indexed(type, "hash");
    assert.isTrue(field.indexed);
    // the hash is 32 bytes, and the type that is hashed is kept: an event's signature names it
    assert.strictEqual(layoutOf(field).signature, "bytes32");
    assert.strictEqual(field.hashed, type);
    assert.isFalse("indexed" in type);
  });

  it.effect("a hash is encoded and decoded as the 32 bytes it is", () =>
    Effect.gen(function* () {
      const name = Abi.indexed(Abi.string, "hash");
      assert.strictEqual(yield* Abi.encode(name, hash), hash);
      assert.strictEqual(yield* Abi.decode(name, hash), hash);
      const short = yield* Effect.flip(Abi.encode(name, "0x1234"));
      assert.strictEqual(short._tag, "AbiError");
    }),
  );

  it.each(hashed)(
    "%s that is not marked as a hash is no type, and says how to mark it",
    (signature, type) => {
      const field = Abi.indexed(type);
      assert.isTrue(field.indexed);
      const layout = layoutOf(field);
      assert.strictEqual(
        layout.kind === "invalid" && layout.reason,
        `${signature} is stored in a topic as its hash: mark it with Abi.indexed(type, "hash")`,
      );
    },
  );

  it.each(values)(
    "%s that is marked as a hash is no type, and says how to mark it",
    (signature, type) => {
      const field = Abi.indexed(type, "hash");
      assert.isTrue(field.indexed);
      const layout = layoutOf(field);
      assert.strictEqual(
        layout.kind === "invalid" && layout.reason,
        `${signature} is stored in a topic as it is: mark it with Abi.indexed(type)`,
      );
    },
  );

  it.effect("a type marked the wrong way fails every use, and throws nothing", () =>
    Effect.gen(function* () {
      const unmarked = Abi.indexed(Abi.string);
      const encoded = yield* Effect.flip(Abi.encode(unmarked, "alice"));
      assert.strictEqual(
        encoded.message,
        'string is stored in a topic as its hash: mark it with Abi.indexed(type, "hash")',
      );
      const decoded = yield* Effect.flip(Abi.decode(Abi.indexed(Abi.address, "hash"), hash));
      assert.strictEqual(
        decoded.message,
        "address is stored in a topic as it is: mark it with Abi.indexed(type)",
      );
    }),
  );

  it("what is no Solidity type stays none, marked either way", () => {
    const notAType = Schema.String as never as Abi.Type<string>;
    for (const field of [Abi.indexed(notAType), Abi.indexed(notAType, "hash")]) {
      const layout = layoutOf(field);
      assert.isTrue(field.indexed);
      assert.strictEqual(
        layout.kind === "invalid" && layout.reason,
        "Not a Solidity type: a type is built from the types of Abi",
      );
    }
  });

  it("a type of one's own is stored as the type it is built on, whatever it is in code", () => {
    // text under a brand is still text: it is stored as its hash
    const Label = Abi.string.pipe(Schema.brand("Label"));
    assert.strictEqual(layoutOf(Abi.indexed(Label, "hash")).signature, "bytes32");
    assert.strictEqual(layoutOf(Abi.indexed(Label)).kind, "invalid");
    // an amount read as text is still one word: it is stored as it is
    const Amount = Abi.uint256.pipe(
      Schema.decodeTo(Schema.String, {
        decode: SchemaGetter.transform(String),
        encode: SchemaGetter.transform(BigInt),
      }),
    );
    assert.strictEqual(layoutOf(Abi.indexed(Amount)).signature, "uint256");
    assert.strictEqual(layoutOf(Abi.indexed(Amount, "hash")).kind, "invalid");
  });
});
