import { assert, describe, expectTypeOf, it } from "@effect/vitest";
import { Effect, Result, Schema } from "effect";
import { domainSeparator, hashStruct, hashTypedData } from "viem";
import { digest } from "../../src/crypto/TypedData.ts";
import { Abi, Address, Fn, Hash, Hex, Signer, TypedData } from "../../src/index.ts";
import { ok } from "../crypto/keys.ts";
import { mail, permit, permit2Batch } from "../crypto/typedData.fixtures.ts";
import { Alice, alice } from "./local/kit.ts";

const domain = {
  name: "Exchange",
  version: "1",
  chainId: 1,
  verifyingContract: Address.makeUnsafe("0xCcCCccccCCCCcCCCCCCcCcCccCcCCCcCcccccccC"),
} as const;

const Item = TypedData.make("Item", { token: Abi.address, amount: Abi.uint256 });
const Order = TypedData.make("Order", {
  maker: Abi.address,
  items: Abi.array(Item),
  pair: Abi.array(Item, 2),
  open: Abi.bool,
  note: Abi.string,
  expiry: Abi.uint48,
});

const item = { token: domain.verifyingContract, amount: 5n };
const order = {
  maker: alice.address,
  items: [item],
  pair: [item, { ...item, amount: 7n }] as const,
  open: true,
  note: "for you",
  expiry: 1_800_000_000,
};

/** Why typed data is not signed. */
const refusal = (data: Signer.TypedData) => ok(Result.flip(digest(data))).message;

/** The same data, by its hash here and in viem. */
const same = (data: Signer.TypedData, expected: Signer.TypedData) => {
  assert.strictEqual(ok(digest(data)), ok(digest(expected)));
  assert.strictEqual(ok(digest(data)), hashTypedData(data as never));
};

const Failing = Abi.uint256.pipe(
  Abi.mapOrFail({
    decode: (value) =>
      Result.fail(new Abi.Error({ reason: { _tag: "InvalidValue" }, message: `${value}` })),
    encode: () => Result.succeed(1n),
  }),
);

describe("TypedData.make", () => {
  it("writes the data to sign: the domain, every struct under its name, the message", () => {
    const item = [
      { name: "token", type: "address" },
      { name: "amount", type: "uint256" },
    ];
    assert.deepStrictEqual(Order({ domain, message: order }), {
      domain,
      types: {
        Order: [
          { name: "maker", type: "address" },
          { name: "items", type: "Item[]" },
          { name: "pair", type: "Item[2]" },
          { name: "open", type: "bool" },
          { name: "note", type: "string" },
          { name: "expiry", type: "uint48" },
        ],
        Item: item,
      },
      primaryType: "Order",
      // a value is the one `Abi` encodes: a number of 48 bits is a bigint
      message: { ...order, expiry: 1_800_000_000n },
    });
    assert.strictEqual(Order.name, "Order");
    assert.strictEqual(
      ok(digest(Order({ domain, message: order }))),
      hashTypedData(Order({ domain, message: order }) as never),
    );
  });

  it("is the mail of EIP-712, a permit, and the batch of Permit2", () => {
    const Person = TypedData.make("Person", { name: Abi.string, wallet: Abi.address });
    const Mail = TypedData.make("Mail", { from: Person, to: Person, contents: Abi.string });
    same(Mail({ domain: mail.domain, message: mail.message as never }), mail);

    const Permit = TypedData.make("Permit", {
      owner: Abi.address,
      spender: Abi.address,
      value: Abi.uint256,
      nonce: Abi.uint256,
      deadline: Abi.uint256,
    });
    same(Permit({ domain: permit.domain, message: permit.message as never }), permit);

    const Details = TypedData.make("PermitDetails", {
      token: Abi.address,
      amount: Abi.uint160,
      expiration: Abi.uint48,
      nonce: Abi.uint48,
    });
    const Batch = TypedData.make("PermitBatch", {
      details: Abi.array(Details),
      spender: Abi.address,
      sigDeadline: Abi.uint256,
    });
    same(
      Batch({ domain: permit2Batch.domain, message: permit2Batch.message as never }),
      permit2Batch,
    );
  });

  it.effect("is signed", () =>
    Effect.gen(function* () {
      const signature = yield* Signer.signTypedData(Order({ domain, message: order }));
      const expected = yield* Effect.promise(() =>
        alice.viem.signTypedData(Order({ domain, message: order }) as never),
      );
      assert.strictEqual(signature, expected);
    }).pipe(Effect.provide(Alice)),
  );

  it.effect("is a type of Abi: what is signed is what a contract is given", () =>
    Effect.gen(function* () {
      const plain = Abi.struct({ token: Abi.address, amount: Abi.uint256 });
      const encoded = yield* Abi.encode([Item, Abi.bytes], [item, "0x1234"]);
      assert.strictEqual(encoded, yield* Abi.encode([plain, Abi.bytes], [item, "0x1234"]));
      const [decoded] = yield* Abi.decode([Item, Abi.bytes], encoded);
      assert.deepStrictEqual(decoded, { ...item, token: Address.makeUnsafe(item.token) });
      const fill = Fn.nonpayable("fill", { inputs: [Item, Abi.bytes] });
      assert.strictEqual(fill.signature, "fill((address,uint256),bytes)");
    }),
  );

  it("writes the value of a type that maps as the type it maps from", () => {
    const Id = Abi.uint256.pipe(
      Abi.map({ decode: (id) => `#${id}`, encode: (id) => BigInt(id.slice(1)) }),
    );
    const Ticket = TypedData.make("Ticket", { id: Id, ids: Abi.array(Id) });
    const data = Ticket({ domain: {}, message: { id: "#7", ids: ["#1", "#2"] } });
    assert.deepStrictEqual(data.types, {
      Ticket: [
        { name: "id", type: "uint256" },
        { name: "ids", type: "uint256[]" },
      ],
    });
    assert.deepStrictEqual(data.message, { id: 7n, ids: [1n, 2n] });
  });

  it("is piped as any type of Abi", () => {
    const Amount = Item.pipe(
      Abi.map({
        decode: ({ amount }) => amount,
        encode: (amount: bigint) => ({ ...item, amount }),
      }),
    );
    const { message } = TypedData.make("Box", { amount: Amount })({
      domain,
      message: { amount: 9n },
    });
    assert.deepStrictEqual(message, { amount: { ...item, amount: 9n } });
  });

  it("holds the fields of the domain it is given, and no other", () => {
    const { domain, types } = Item({ domain: { chainId: 10n }, message: item });
    assert.deepStrictEqual(domain, { chainId: 10n });
    assert.deepStrictEqual(Object.keys(types), ["Item"]);
  });

  it("leaves a value that is none of its type to the signer, which names it", () => {
    const over = Item({ domain, message: { ...item, amount: -1n } });
    assert.include(refusal(over), "amount");
    // from JavaScript
    assert.isString(refusal(Item({ domain, message: undefined as never })));
    assert.isString(refusal(Item({ domain, message: { token: item.token } as never })));
  });

  it("two structs under one name are refused, and a struct that has none", () => {
    const Other = TypedData.make("Item", { id: Abi.uint256 });
    const Two = TypedData.make("Two", { item: Item, other: Other });
    assert.include(refusal(Two({ domain, message: { item, other: { id: 1n } } })), "another Item");
    // the same struct twice, or two alike, are one
    const Alike = TypedData.make("Item", { token: Abi.address, amount: Abi.uint256 });
    const Both = TypedData.make("Both", { a: Item, b: Alike });
    assert.deepStrictEqual(
      Object.keys(Both({ domain, message: { a: item, b: item } }).types).toSorted(),
      ["Both", "Item"],
    );
    const Unnamed = TypedData.make("Unnamed", { point: Abi.struct({ x: Abi.uint256 }) });
    assert.include(refusal(Unnamed({ domain, message: { point: { x: 1n } } })), "(uint256)");
  });

  it("a struct inside another of the same name is refused, and not dropped from the hash", () => {
    const Inner = TypedData.make("A", { y: Abi.uint256 });
    const Outer = TypedData.make("A", { y: Abi.uint256, x: Inner });
    assert.strictEqual(
      refusal(Outer({ domain, message: { y: 1n, x: { y: 2n } } })),
      "The primary type another A is not declared",
    );
  });

  it("the fields `Abi.struct` refuses are refused, with its reason", () => {
    const Empty = TypedData.make("Empty", {});
    assert.strictEqual(
      refusal(Empty({ domain, message: {} })),
      "The primary type Empty (A struct has one field or more) is not declared",
    );
    // each would be hashed as the fields it reads as
    for (const name of ["a,uint256 b", "1"]) {
      const Stray = TypedData.make("Stray", { [name]: Abi.uint256 });
      assert.include(refusal(Stray({ domain, message: { [name]: 1n } })), JSON.stringify(name));
      const Around = TypedData.make("Around", { stray: Stray });
      const message = { stray: { [name]: 1n } };
      assert.include(refusal(Around({ domain, message })), JSON.stringify(name));
    }
  });

  it("checks the message, the domain and the fields where they are written", () => {
    expectTypeOf(Order).toExtend<TypedData.Struct<any>>();
    expectTypeOf<Parameters<typeof Item>[0]["message"]>().toEqualTypeOf<{
      readonly token: Address.Address;
      readonly amount: bigint;
    }>();
    // @ts-expect-error the amount is a bigint
    void Item({ domain, message: { ...item, amount: 1 } });
    // @ts-expect-error a field is missing
    void Item({ domain, message: { token: item.token } });
    // @ts-expect-error a field no struct has
    void Item({ domain, message: { ...item, spender: item.token } });
    // @ts-expect-error a key no domain has
    void Item({ domain: { chainID: 1 }, message: item });
    // @ts-expect-error a type that can fail as it is read is no field
    void TypedData.make("Refused", { value: Failing });
    // @ts-expect-error a Schema is no type of Solidity
    void TypedData.make("Refused", { value: Schema.String });
  });
});

describe("the hashes of a struct and of a domain", () => {
  const Person = TypedData.make("Person", { name: Abi.string, wallet: Abi.address });
  const Mail = TypedData.make("Mail", { from: Person, to: Person, contents: Abi.string });
  const message = mail.message as Parameters<typeof Mail.hash>[0];

  it.effect("are those the standard prints for its mail", () =>
    Effect.gen(function* () {
      assert.strictEqual(
        yield* Mail.encodedType,
        "Mail(Person from,Person to,string contents)Person(string name,address wallet)",
      );
      assert.strictEqual(
        yield* Mail.typeHash,
        "0xa0cedeb2dc280ba39b857546d74f5549c3a1d7bdc2dd96bf881f76108e23dac2",
      );
      assert.strictEqual(
        yield* Mail.hash(message),
        "0xc52c0ee5d84264471806290a3f2c4cecfc5490626bf912d01f240d7a274b371e",
      );
      assert.strictEqual(
        yield* TypedData.separator(mail.domain),
        "0xf2cee375fa42b42143804025fc449deafd50cc031ca257e0b194a650a912090f",
      );
    }),
  );

  it.effect.prop(
    "are the two halves of what is signed, and those of viem",
    {
      maker: Hex.sized(20),
      amount: Schema.BigInt.check(
        Schema.isBetweenBigInt({ minimum: 0n, maximum: 2n ** 256n - 1n }),
      ),
      note: Schema.String,
      salt: Hex.sized(32),
      // which of the five fields the domain has
      has: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 31 })),
    },
    ({ maker, amount, note, salt, has }) =>
      Effect.gen(function* () {
        const token = Address.makeUnsafe(maker);
        const item = { token, amount };
        const order = {
          maker: token,
          items: [item, item],
          pair: [item, item] as const,
          open: amount % 2n === 0n,
          note,
          expiry: 7,
        };
        const all = { name: note, version: "", chainId: amount, verifyingContract: token, salt };
        const domain: TypedData.Domain = Object.fromEntries(
          Object.entries(all).filter((_, bit) => (has >> bit) % 2 === 1),
        );
        const data = Order({ domain, message: order });
        const struct = yield* Order.hash(order);
        const separator = yield* TypedData.separator(domain);
        assert.strictEqual(
          struct,
          hashStruct({ data: data.message, primaryType: "Order", types: data.types } as never),
        );
        assert.strictEqual(separator, domainSeparator({ domain } as never));
        assert.strictEqual(
          Hash.keccak256(yield* Hex.toBytes(Hex.concat(["0x1901", separator, struct]))),
          ok(digest(data)),
        );
      }),
  );

  it.effect("say which of the three is wrong, and never die", () =>
    Effect.gen(function* () {
      const why = <A>(self: Effect.Effect<A, TypedData.Error>) =>
        Effect.map(Effect.flip(self), ({ reason, message }) => [reason._tag, message]);
      const Unnamed = TypedData.make("Unnamed", { point: Abi.struct({ x: Abi.uint256 }) });
      const unnamed = [
        "InvalidDefinition",
        "Unnamed.point is of type (uint256), which is neither declared nor a type of Solidity",
      ];
      assert.deepStrictEqual(yield* why(Unnamed.encodedType), unnamed);
      assert.deepStrictEqual(yield* why(Unnamed.typeHash), unnamed);
      assert.deepStrictEqual(yield* why(Unnamed.hash({ point: { x: 1n } })), unnamed);

      const [tag, message] = yield* why(Item.hash({ ...item, amount: -1n }));
      assert.strictEqual(tag, "InvalidValue");
      assert.include(message, "Item.amount");
      for (const value of [undefined, null, 1, "", [], { token: item.token }]) {
        assert.strictEqual((yield* why(Item.hash(value as never)))[0], "InvalidValue");
      }

      const chainID = { name: "Exchange", chainID: 1 } as never;
      assert.deepStrictEqual(yield* why(TypedData.separator(chainID)), [
        "InvalidDomain",
        "The domain has the field chainID, which EIP-712 does not define",
      ]);
      assert.deepStrictEqual(yield* why(TypedData.separator({ salt: "0x12" })), [
        "InvalidValue",
        "EIP712Domain.salt is not of type bytes32",
      ]);
      // from JavaScript
      assert.strictEqual((yield* why(TypedData.separator(undefined as never)))[0], "InvalidDomain");
    }),
  );
});
