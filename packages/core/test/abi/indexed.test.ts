import { assert, describe, it } from "@effect/vitest";
import { Effect, Schema, SchemaGetter } from "effect";
import { Abi, type Hex } from "../../src/index.ts";
import { layoutOf } from "../../src/abi/Type.ts";

const hash = `0x${"ab".repeat(32)}` as Hex.Hex;

/** A struct, and a struct as a class: both are stored in a topic as a hash. */
const Order = Abi.struct({ maker: Abi.address, amount: Abi.uint256 });
class Position extends Abi.Class<Position>("Position")({ shares: Abi.uint256 }) {}

/** The types a topic holds as they are. */
const values: ReadonlyArray<readonly [string, Abi.Type<any>]> = [
  ["address", Abi.address],
  ["bool", Abi.bool],
  ["uint256", Abi.uint256],
  ["int24", Abi.int24],
  ["bytes4", Abi.bytes4],
  ["bytes32", Abi.bytes32],
];

/** The types a topic cannot hold, as `Abi` gives them: each says so itself. */
const references: ReadonlyArray<readonly [string, Abi.Reference<any>]> = [
  ["string", Abi.string],
  ["bytes", Abi.bytes],
  ["uint256[]", Abi.array(Abi.uint256)],
  ["address[2]", Abi.array(Abi.address, 2)],
  ["(address,bool)", Abi.tuple([Abi.address, Abi.bool])],
  ["(address,uint256)", Order],
  ["(uint256)", Position],
];

/** Types of one's own built on one of them: a transformation is a new type, which says nothing. */
const Label = Abi.string.pipe(Schema.brand("Label"));
const own: ReadonlyArray<readonly [string, Abi.Type<any>]> = [
  ["string", Label],
  ["string", Abi.string.annotate({ title: "a name" })],
  ["bytes", Abi.bytes.check(Schema.isMinLength(4))],
  ["uint256[]", Abi.array(Abi.uint256).check(Schema.isMinLength(1))],
  [
    "string",
    Abi.string.pipe(
      Schema.decodeTo(Schema.Number, {
        decode: SchemaGetter.transform(Number),
        encode: SchemaGetter.transform(String),
      }),
    ),
  ],
  ["(address,uint256)", Order.annotate({ title: "an order" })],
  ["(uint256)", Position.annotate({ title: "a position" })],
];

const reasonOf = (type: Abi.Type<any>) => {
  const layout = layoutOf(type);
  return layout.kind === "invalid" ? layout.reason : undefined;
};

describe("a reference type", () => {
  it.each(references)("%s says that a topic cannot hold it", (signature, type) => {
    assert.isTrue(type.reference);
    // the mark changes nothing of the type: its layout is the one it had
    assert.strictEqual(layoutOf(type).signature, signature);
  });

  it.each(values)("%s does not: a topic holds it", (_, type) => {
    assert.isFalse("reference" in type);
  });

  it.each(own)("a type of one's own built on %s no longer says it", (_, type) => {
    assert.isFalse("reference" in type && type.reference === true);
  });

  it.effect("encodes and decodes as it did", () =>
    Effect.gen(function* () {
      const data = yield* Abi.encode(
        [Abi.string, Abi.array(Abi.uint8), Order],
        [
          "alice",
          [1, 2],
          { maker: "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266" as never, amount: 5n },
        ],
      );
      const [name, path, order] = yield* Abi.decode(
        [Abi.string, Abi.array(Abi.uint8), Order],
        data,
      );
      assert.deepStrictEqual([name, path, order.amount], ["alice", [1, 2], 5n]);
      assert.instanceOf(
        yield* Abi.decode(Position, yield* Abi.encode(Position, new Position({ shares: 7n }))),
        Position,
      );
    }),
  );
});

describe("Abi.indexed", () => {
  it.each(values)("%s is stored as it is: marked, it is the same type", (signature, type) => {
    const field = Abi.indexed(type);
    assert.isTrue(field.indexed);
    assert.isUndefined(field.hashed);
    assert.strictEqual(layoutOf(field), layoutOf(type));
    assert.strictEqual(layoutOf(field).signature, signature);
    assert.isFalse("indexed" in type);
  });

  it.each(references)("%s is stored as its hash: marked, it is the hash", (_, type) => {
    const field = Abi.indexed(type);
    assert.isTrue(field.indexed);
    // the hash is 32 bytes, and the type that is hashed is kept: an event's signature names it
    assert.strictEqual(layoutOf(field).signature, "bytes32");
    assert.strictEqual(field.hashed, type);
    assert.isFalse("indexed" in type);
  });

  it.each(references)("%s is the same hash when the word says it too", (_, type) => {
    const field = Abi.indexed(type, "hash");
    assert.isTrue(field.indexed);
    assert.strictEqual(layoutOf(field).signature, "bytes32");
    assert.strictEqual(field.hashed, type);
  });

  it.effect("a hash is encoded and decoded as the 32 bytes it is", () =>
    Effect.gen(function* () {
      for (const name of [Abi.indexed(Abi.string), Abi.indexed(Abi.string, "hash")]) {
        assert.strictEqual(yield* Abi.encode(name, hash), hash);
        assert.strictEqual(yield* Abi.decode(name, hash), hash);
        const short = yield* Effect.flip(Abi.encode(name, "0x1234"));
        assert.strictEqual(short._tag, "AbiError");
      }
    }),
  );

  it.each(own)("a type of one's own built on %s is the hash with the word", (_, type) => {
    const field = Abi.indexed(type, "hash");
    assert.strictEqual(layoutOf(field).signature, "bytes32");
    assert.strictEqual(field.hashed, type);
  });

  it.each(own)(
    "a type of one's own built on %s is no type without it, and says how to mark it",
    (signature, type) => {
      const field = Abi.indexed(type);
      assert.isTrue(field.indexed);
      assert.strictEqual(
        reasonOf(field),
        `${signature} is stored in a topic as its hash: mark it with Abi.indexed(type, "hash")`,
      );
    },
  );

  it.each(values)(
    "%s that is marked as a hash is no type, and says how to mark it",
    (signature, type) => {
      const field = Abi.indexed(type, "hash");
      assert.isTrue(field.indexed);
      assert.strictEqual(
        reasonOf(field),
        `${signature} is stored in a topic as it is: mark it with Abi.indexed(type)`,
      );
    },
  );

  it.effect("a type marked the wrong way fails every use, and throws nothing", () =>
    Effect.gen(function* () {
      const encoded = yield* Effect.flip(Abi.encode(Abi.indexed(Label), "alice" as never));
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
    const fields = [
      Abi.indexed(notAType),
      Abi.indexed(notAType, "hash"),
      // a list of what is no type says it is a reference type, and is still no type
      Abi.indexed(Abi.array(notAType)),
    ];
    for (const field of fields) {
      assert.isTrue(field.indexed);
      assert.strictEqual(
        reasonOf(field),
        "Not a Solidity type: a type is built from the types of Abi",
      );
    }
  });

  it("a type of one's own on a type a topic holds is stored as it is, whatever it is in code", () => {
    // an amount read as text is still one word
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
