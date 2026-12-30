import { assert, describe, it } from "@effect/vitest";
import { Effect, Result, Schema } from "effect";
import { hashTypedData } from "viem";
import * as Secp256k1 from "../../src/crypto/Secp256k1.ts";
import * as Signature from "../../src/crypto/Signature.ts";
import * as TypedData from "../../src/crypto/TypedData.ts";
import { encodeType } from "../../src/crypto/typedData/types.ts";
import { Hash, Hex, type Signer } from "../../src/index.ts";
import { Account, accounts, ok, Whole } from "./keys.ts";
import * as Fixtures from "./typedData.fixtures.ts";

const { mail, permit, permit2Batch } = Fixtures;

/** What the digest fails with. */
const refusal = (data: Signer.TypedData) => ok(Result.flip(TypedData.digest(data))).message;

/** The mail example with one of its values replaced. */
const mailWith = (message: Record<string, unknown>): Signer.TypedData => ({
  ...mail,
  message: { ...mail.message, ...message },
});

/** Typed data of one field, to try a value against a type. */
const one = (
  type: string,
  value: unknown,
  types?: Signer.TypedData["types"],
): Signer.TypedData => ({
  domain: {},
  types: { ...types, Box: [{ name: "value", type }] },
  primaryType: "Box",
  message: { value },
});

const Uint = (bits: number) =>
  Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 0n, maximum: 2n ** BigInt(bits) - 1n }));
const Int = (bits: number) =>
  Schema.BigInt.check(
    Schema.isBetweenBigInt({
      minimum: -(2n ** BigInt(bits - 1)),
      maximum: 2n ** BigInt(bits - 1) - 1n,
    }),
  );

/** A message of every kind of value, generated. */
const Order = Schema.Struct({
  maker: Hex.sized(20),
  amount: Uint(256),
  delta: Int(256),
  tick: Int(24),
  open: Schema.Boolean,
  selector: Hex.sized(4),
  root: Hex.sized(32),
  payload: Whole,
  note: Schema.String,
  path: Schema.Array(Hex.sized(20)),
  fills: Schema.Array(Schema.Struct({ taker: Hex.sized(20), filled: Uint(128) })),
  grid: Schema.Array(Schema.Tuple([Uint(8), Uint(8)])),
});

const orderTypes = {
  Order: [
    { name: "maker", type: "address" },
    { name: "amount", type: "uint256" },
    { name: "delta", type: "int256" },
    { name: "tick", type: "int24" },
    { name: "open", type: "bool" },
    { name: "selector", type: "bytes4" },
    { name: "root", type: "bytes32" },
    { name: "payload", type: "bytes" },
    { name: "note", type: "string" },
    { name: "path", type: "address[]" },
    { name: "fills", type: "Fill[]" },
    { name: "grid", type: "uint8[2][]" },
  ],
  Fill: [
    { name: "taker", type: "address" },
    { name: "filled", type: "uint128" },
  ],
};

/** Structs made up at random: each has fields of Solidity's types, of the next struct, or lists. */
const Shapes = Schema.NonEmptyArray(
  Schema.NonEmptyArray(
    Schema.Struct({
      name: Schema.Literals(["a", "Z", "_", "$", "from", "constructor"]),
      type: Schema.Literals([
        ...([
          "struct",
          "struct",
          "address",
          "bool",
          "string",
          "bytes",
          "bytes1",
          "bytes31",
        ] as const),
        ...(["bytes32", "uint8", "uint128", "uint256", "int8", "int136", "int256"] as const),
      ]),
      lists: Schema.Literals(["", "", "[]", "[2]", "[0]", "[][2]", "[2][]"]),
    }),
  ).check(Schema.isMaxLength(5)),
).check(Schema.isMaxLength(3));

/** A value of a type, made of the hash of its path. */
const valueOf = (types: Signer.TypedData["types"], type: string, path: string): unknown => {
  const [, item, length] = /^(.+)\[(\d*)\]$/.exec(type) ?? [];
  const word = Hash.keccak256Utf8(path);
  if (item !== undefined) {
    const items = length === "" ? Number(BigInt(word) % 3n) : Number(length);
    return Array.from({ length: items }, (_, at) => valueOf(types, item, `${path}[${at}]`));
  }
  if (Object.hasOwn(types, type)) {
    const fields = types[type]!.map(({ name, type }) => [
      name,
      valueOf(types, type, `${path}.${name}`),
    ]);
    return Object.fromEntries(fields);
  }
  const [, kind, size] = /^([a-z]+)(\d*)$/.exec(type)!;
  const values: Record<string, unknown> = {
    address: Hex.slice(word, 0, 20),
    bool: BigInt(word) % 2n === 0n,
    string: path,
    bytes: Hex.slice(word, 0, size === "" ? Number(BigInt(word) % 33n) : Number(size)),
    uint: BigInt.asUintN(Number(size), BigInt(word)),
    int: BigInt.asIntN(Number(size), BigInt(word)),
  };
  return values[kind!];
};

describe("TypedData", () => {
  it("hashes the example of EIP-712", () => {
    assert.strictEqual(
      ok(TypedData.digest(mail)),
      "0xbe609aee343fb3c4b28e1df9e632fca64fcfaede20f02e86244efddf30957bd2",
    );
  });

  it.each(Object.entries(Fixtures.all))("hashes %s as viem does", (_, data) => {
    assert.strictEqual(ok(TypedData.digest(data)), hashTypedData(data as never));
  });

  it.prop("hashes generated messages as viem does", [Order, Uint(64)], ([message, chainId]) => {
    const data = { domain: { chainId }, types: orderTypes, primaryType: "Order", message };
    assert.strictEqual(ok(TypedData.digest(data)), hashTypedData(data as never));
  });

  it.effect.prop("signed, is what viem's account signs", [Account], ([index]) =>
    Effect.gen(function* () {
      const account = accounts[index]!;
      for (const data of Object.values(Fixtures.all)) {
        const digest = ok(TypedData.digest(data));
        const signature = Signature.toHex(ok(Secp256k1.sign(digest, account.key)));
        const expected = yield* Effect.promise(() => account.viem.signTypedData(data as never));
        assert.strictEqual(signature, expected);
      }
    }),
  );

  it.prop("hashes generated types as viem does", [Shapes, Uint(64)], ([shapes, salt]) => {
    const names = shapes.map((_, index) => `T${Hash.keccak256Utf8(`${salt}${index}`).slice(-6)}`);
    const types = Object.fromEntries(
      shapes.map((fields, index) => [
        names[index]!,
        fields.map(({ lists, name, type }, at) => ({
          name: `${name}${at}`,
          type: `${type === "struct" ? (names[index + 1] ?? "bool") : type}${lists}`,
        })),
      ]),
    );
    const primaryType = names[0]!;
    const message = valueOf(types, primaryType, `${salt}`) as Record<string, unknown>;
    const data = { domain: { name: "Types" }, types, primaryType, message };
    assert.strictEqual(ok(TypedData.digest(data)), hashTypedData(data as never));
  });

  it("hashes an object that is in many places once for each type it has there", () => {
    let reads = 0;
    // 30 objects, each twice in the next: 2^30 ways to the last one
    let message: Record<string, unknown> = { next: [] };
    for (let level = 0; level < 30; level++) {
      const next = [message, message];
      message = Object.defineProperty({}, "next", { get: () => (reads++, next) });
    }
    const types = { Node: [{ name: "next", type: "Node[]" }] };
    ok(TypedData.digest({ domain: {}, types, primaryType: "Node", message }));
    assert.strictEqual(reads, 30);

    // the same object under two types, and in a list: as if each were written out
    const point = { x: 1n, y: 2n };
    const both = (written: (value: object) => object) => ({
      domain: {},
      types: {
        Pair: [
          { name: "a", type: "Point" },
          { name: "b", type: "Tniop" },
          { name: "all", type: "Point[]" },
        ],
        Point: [
          { name: "x", type: "uint8" },
          { name: "y", type: "uint256" },
        ],
        Tniop: [
          { name: "y", type: "uint256" },
          { name: "x", type: "uint8" },
        ],
      },
      primaryType: "Pair",
      message: {
        a: written(point),
        b: written(point),
        all: [written(point), written(point)],
      },
    });
    const shared = both((value) => value);
    assert.strictEqual(ok(TypedData.digest(shared)), hashTypedData(shared as never));
    assert.strictEqual(
      ok(TypedData.digest(shared)),
      ok(TypedData.digest(both((value) => ({ ...value })))),
    );
  });

  it("builds the domain from the fields it has, in the order of the standard", () => {
    const fields = {
      salt: `0x${"11".repeat(32)}`,
      verifyingContract: "0xCcCCccccCCCCcCCCCCCcCcCccCcCCCcCcccccccC",
      chainId: 10,
      version: "2",
      name: "Shuffled",
    };
    const entries = Object.entries(fields);
    // every subset of the five fields, the empty one included
    for (let subset = 0; subset < 2 ** entries.length; subset++) {
      const domain = Object.fromEntries(entries.filter((_, index) => (subset >> index) & 1));
      const data = { ...permit, domain };
      assert.strictEqual(ok(TypedData.digest(data)), hashTypedData(data as never));
    }
    // a field left undefined or null is not a field
    assert.strictEqual(
      ok(TypedData.digest({ ...permit, domain: { name: "A", version: undefined, salt: null } })),
      ok(TypedData.digest({ ...permit, domain: { name: "A" } })),
    );
  });

  it("hashes the domain alone when it is the primary type", () => {
    const data = { ...mail, primaryType: "EIP712Domain" };
    assert.strictEqual(ok(TypedData.digest(data)), hashTypedData(data as never));
    assert.notStrictEqual(ok(TypedData.digest(data)), ok(TypedData.digest(mail)));
  });

  it("takes an integer as a bigint, a number, or digits in a string", () => {
    const digest = (value: unknown) => ok(TypedData.digest(one("int64", value)));
    assert.strictEqual(digest(255n), digest(255));
    assert.strictEqual(digest(255n), digest("255"));
    assert.strictEqual(digest(255n), digest("0xff"));
    assert.strictEqual(digest(255n), digest("0xFF"));
    assert.strictEqual(digest(-255n), digest(-255));
    assert.strictEqual(digest(-255n), digest("-255"));
    assert.strictEqual(digest(0n), digest("-0"));
  });

  it("takes hex and addresses in either case", () => {
    const digest = (type: string, value: string) => ok(TypedData.digest(one(type, value)));
    assert.strictEqual(digest("bytes4", "0xA9059CBB"), digest("bytes4", "0xa9059cbb"));
    assert.strictEqual(digest("bytes", "0xDEADBEEF"), digest("bytes", "0xdeadbeef"));
    const address = "0xCD2a3d9F938E13CD947Ec05AbC7FE734Df8DD826";
    assert.strictEqual(digest("address", address), digest("address", address.toLowerCase()));
  });

  it("ignores what a message has beyond its fields", () => {
    assert.strictEqual(ok(TypedData.digest(mailWith({ extra: 1 }))), ok(TypedData.digest(mail)));
  });

  describe("a field whose name writes another type", () => {
    const { forgedOrder, seaportOrder } = Fixtures;

    it("is an order of Seaport that nobody was shown, and is refused", () => {
      // the text of the two types is the same, and so is the digest, as viem computes it
      const real =
        "OrderComponents(address offerer,address zone,OfferItem[] offer,ConsiderationItem[] consideration,uint8 orderType,uint256 startTime,uint256 endTime,bytes32 zoneHash,uint256 salt,bytes32 conduitKey,uint256 counter)ConsiderationItem(uint8 itemType,address token,uint256 identifierOrCriteria,uint256 startAmount,uint256 endAmount,address recipient)OfferItem(uint8 itemType,address token,uint256 identifierOrCriteria,uint256 startAmount,uint256 endAmount)";
      assert.strictEqual(encodeType(seaportOrder.types, "OrderComponents"), real);
      assert.strictEqual(encodeType(forgedOrder.types, "OrderComponents"), real);
      assert.strictEqual(
        hashTypedData(forgedOrder as never),
        ok(TypedData.digest(seaportOrder as never)),
      );
      assert.strictEqual(
        refusal(forgedOrder),
        'The type OrderComponents has a field named "zone,OfferItem[] offer,ConsiderationItem[] consideration,uint8 orderType": with a parenthesis or a comma, it would be signed as another type',
      );
    });

    const named = (name: string): Signer.TypedData => ({
      domain: {},
      types: { Box: [{ name, type: "uint8" }] },
      primaryType: "Box",
      message: { [name]: 1 },
    });

    it.each(["a,uint8 b", "a)Box(uint8 b", "a(", ")", ","])("%s is refused", (name) => {
      assert.include(refusal(named(name)), `has a field named ${JSON.stringify(name)}`);
      // also in a struct that no value is of, and in the domain
      const { types } = named(name);
      assert.include(refusal({ ...mail, types: { ...mail.types, ...types } }), "The type Box");
      const domain = { EIP712Domain: types["Box"]! };
      assert.include(
        refusal({ ...mail, types: { ...mail.types, ...domain } }),
        "The type EIP712Domain",
      );
    });

    it("a name that is empty is refused", () => {
      assert.strictEqual(refusal(named("")), "The type Box has a field with no name or no type");
    });

    it.each(["a b", "a-b", "a[0]", "a.b", "é", "1", "$_"])(
      "%s writes no other type: it is hashed as viem does",
      (name) => {
        assert.strictEqual(ok(TypedData.digest(named(name))), hashTypedData(named(name) as never));
      },
    );
  });

  describe("hashes the types it needs, once", () => {
    it("5,000 structs, in no time: the type of one no value is of is not hashed", () => {
      // each uses all those after it, so that the type of each is as long as the types together
      const name = (index: number) => `Struct${index}`;
      const chain = Object.fromEntries(
        Array.from({ length: 5000 }, (_, index) => [
          name(index),
          [{ name: "next", type: index === 4999 ? "bool" : `${name(index + 1)}[]` }],
        ]),
      );
      const data = { ...mail, types: { ...mail.types, ...chain } };
      const times = [1, 2, 3].map(() => {
        const start = performance.now();
        assert.strictEqual(ok(TypedData.digest(data)), ok(TypedData.digest(mail)));
        return performance.now() - start;
      });
      assert.isBelow(Math.min(...times), 1000);
    });

    it("a list of 1,000 structs, whose type is hashed once", () => {
      // the type of the items is 100,000 characters: hashed for each, it takes seconds
      const wide = Array.from({ length: 5000 }, (_, at) => ({
        name: `field${at}`,
        type: "bool[]",
      }));
      const data = (length: number): Signer.TypedData => ({
        domain: {},
        types: {
          Item: [{ name: "wide", type: "Wide[]" }],
          Wide: wide,
          List: [{ name: "items", type: "Item[]" }],
        },
        primaryType: "List",
        message: { items: Array.from({ length }, () => ({ wide: [] })) },
      });
      const start = performance.now();
      ok(TypedData.digest(data(1000)));
      assert.isBelow(performance.now() - start, 1000);
      assert.strictEqual(ok(TypedData.digest(data(2))), hashTypedData(data(2) as never));
    });
  });

  describe("names what is malformed", () => {
    it.each<readonly [name: string, data: Signer.TypedData, named: string]>([
      ["a primary type that is not declared", { ...mail, primaryType: "Letter" }, "Letter"],
      ["a primary type that only objects have", { ...mail, primaryType: "toString" }, "toString"],
      ["a field of a type that is not declared", one("Persn", {}), "Box.value is of type Persn"],
      [
        "an array of a type that is not declared",
        one("Persn[2][]", []),
        "Box.value is of type Persn[2][]",
      ],
      ["uint, which is not a type of typed data", one("uint", 1), "Box.value is of type uint,"],
      ["int", one("int", 1), "Box.value is of type int,"],
      ["an integer of 7 bits", one("uint7", 1), "Box.value is of type uint7"],
      ["an integer of 264 bits", one("int264", 1), "Box.value is of type int264"],
      ["an integer of 08 bits", one("uint08", 1), "Box.value is of type uint08"],
      ["bytes33", one("bytes33", "0x"), "Box.value is of type bytes33"],
      ["bytes0", one("bytes0", "0x"), "Box.value is of type bytes0"],
      ["a tuple", one("(uint256,address)", []), "Box.value is of type (uint256,address)"],
      ["an array that is not closed", one("uint256[", []), "Box.value is of type uint256["],
      ["an array of a negative length", one("uint256[-1]", []), "Box.value is of type uint256[-1]"],
      ["a struct named as an integer", one("uint256", 1, { uint256: [] }), "The type uint256"],
      ["a struct named as an address", one("bool", true, { address: [] }), "The type address"],
      [
        "a struct named as bytes of no size",
        one("bool", true, { bytes7x: [], bytes99: [] }),
        "The type bytes99",
      ],
      ["a struct named as an array", one("bool", true, { "Person[]": [] }), "The type Person[]"],
      [
        "a struct named with a parenthesis",
        one("bool", true, { "A(uint256 x)": [] }),
        "The type A(uint256 x)",
      ],
      ["a struct with no name", one("bool", true, { "": [] }), "The type "],
      [
        "a struct that is not a list of fields",
        one("bool", true, { Person: { name: "string" } as never }),
        "The type Person is not a list of fields",
      ],
      [
        "a field with no type",
        one("bool", true, { Person: [{ name: "wallet" } as never] }),
        "The type Person has a field with no name or no type",
      ],
      [
        "a struct whose list of fields has a hole",
        // oxlint-disable-next-line no-sparse-arrays
        one("bool", true, { Person: [, { name: "wallet", type: "address" }] as never }),
        "The type Person has a field with no name or no type",
      ],
      [
        "a message with a field missing",
        mailWith({ contents: undefined }),
        "Mail.contents is missing",
      ],
      [
        "a nested struct with a field missing",
        mailWith({ to: { name: "Bob" } }),
        "Mail.to.wallet is missing",
      ],
      ["a struct that is null", mailWith({ from: null }), "Mail.from is not of type Person"],
      ["a struct that is a list", mailWith({ from: ["Cow"] }), "Mail.from is not of type Person"],
      ["a struct that is a text", mailWith({ from: "Cow" }), "Mail.from is not of type Person"],
      [
        "a string that is a number",
        mailWith({ contents: 5 }),
        "Mail.contents is not of type string",
      ],
      [
        "an address that is too short",
        mailWith({ to: { name: "Bob", wallet: "0xbBbB" } }),
        "Mail.to.wallet is not of type address",
      ],
      [
        "an address with a bad checksum",
        mailWith({ to: { name: "Bob", wallet: "0xCD2a3d9F938E13CD947Ec05AbC7FE734Df8DD827" } }),
        "Mail.to.wallet is not of type address",
      ],
      ["an integer above its type", one("uint8", 256), "Box.value is not of type uint8"],
      ["a negative unsigned integer", one("uint256", -1n), "Box.value is not of type uint256"],
      ["an integer of 257 bits", one("uint256", 2n ** 256n), "Box.value is not of type uint256"],
      ["a signed integer above its type", one("int8", 128), "Box.value is not of type int8"],
      ["a signed integer below its type", one("int8", "-129"), "Box.value is not of type int8"],
      ["an integer with a fraction", one("uint256", 1.5), "Box.value is not of type uint256"],
      [
        "an integer a number cannot hold",
        one("uint256", 2 ** 53),
        "Box.value is not of type uint256",
      ],
      [
        "an integer that is no number",
        one("uint256", Number.NaN),
        "Box.value is not of type uint256",
      ],
      ["an integer in words", one("uint256", "twelve"), "Box.value is not of type uint256"],
      [
        "an integer that is an empty string",
        one("uint256", ""),
        "Box.value is not of type uint256",
      ],
      ["an integer with spaces", one("uint256", " 12 "), "Box.value is not of type uint256"],
      ["an integer in binary", one("uint256", "0b11"), "Box.value is not of type uint256"],
      ["an integer that is a boolean", one("uint256", true), "Box.value is not of type uint256"],
      ["a boolean that is a number", one("bool", 1), "Box.value is not of type bool"],
      ["a boolean that is a text", one("bool", "true"), "Box.value is not of type bool"],
      [
        "fixed bytes that are too short",
        one("bytes4", "0xa9059c"),
        "Box.value is not of type bytes4",
      ],
      [
        "fixed bytes that are too long",
        one("bytes4", "0xa9059cbb00"),
        "Box.value is not of type bytes4",
      ],
      ["fixed bytes that are not hex", one("bytes2", "0xzzzz"), "Box.value is not of type bytes2"],
      ["bytes that are not hex", one("bytes", "hello"), "Box.value is not of type bytes"],
      ["bytes that end with half of one", one("bytes", "0x123"), "Box.value is not of type bytes"],
      ["bytes that are a number", one("bytes", 5), "Box.value is not of type bytes"],
      [
        "an array that is not one",
        one("uint8[]", { 0: 1, length: 1 }),
        "Box.value is not of type uint8[]",
      ],
      [
        "an array that is short",
        one("uint8[3]", [1, 2]),
        "Box.value has 2 items, and uint8[3] takes 3",
      ],
      ["an array that is long", one("uint8[1][]", [[1], [1, 2]]), "Box.value[1] has 2 items"],
      [
        "an array with a wrong item",
        one("uint8[]", [1, 2, 256]),
        "Box.value[2] is not of type uint8",
      ],
      // oxlint-disable-next-line no-sparse-arrays
      ["an array with a hole", one("uint8[]", [1, , 3]), "Box.value[1] is missing"],
      [
        "a wrong value deep in arrays of structs",
        {
          ...permit2Batch,
          message: {
            ...permit2Batch.message,
            details: [
              (permit2Batch.message.details as ReadonlyArray<object>)[0],
              { token: mail.domain.verifyingContract, amount: 2n ** 160n, expiration: 0, nonce: 0 },
            ],
          },
        },
        "PermitBatch.details[1].amount is not of type uint160",
      ],
      [
        "a domain with a field of its own",
        { ...mail, domain: { name: "A", fork: 1 } },
        "field fork",
      ],
      [
        "a domain whose chain id is no integer",
        { ...mail, domain: { chainId: "mainnet" } },
        "EIP712Domain.chainId is not of type uint256",
      ],
      [
        "a domain whose contract is no address",
        { ...mail, domain: { verifyingContract: "0x1234" } },
        "EIP712Domain.verifyingContract is not of type address",
      ],
      [
        "a domain whose salt is short",
        { ...mail, domain: { salt: "0x1234" } },
        "EIP712Domain.salt is not of type bytes32",
      ],
      [
        "a domain that lacks a field its declared type has",
        { ...Fixtures.declaredDomain, domain: { name: "Ether Mail" } },
        "EIP712Domain.version is missing",
      ],
      [
        "a domain with a field that its declared type leaves out",
        {
          ...Fixtures.declaredDomain,
          types: {
            ...Fixtures.declaredDomain.types,
            EIP712Domain: [{ name: "name", type: "string" }],
          },
        },
        "The domain has the field version, which EIP712Domain does not declare",
      ],
      ["a domain that is no object", { ...mail, domain: "Ether Mail" as never }, "The domain"],
      ["types that are no object", { ...mail, types: [] as never }, "The types"],
      ["a message that is no object", { ...mail, message: "Hello" as never }, "The message"],
      ["a primary type that is no name", { ...mail, primaryType: 5 as never }, "The primary type"],
    ])("%s", (_, data, named) => {
      assert.include(refusal(data), named);
    });

    it("a value that contains itself", () => {
      const link: Record<string, unknown> = { id: 1 };
      link.next = [link];
      const loop = {
        ...Fixtures.everything,
        message: { ...Fixtures.everything.message, chain: link },
      };
      assert.include(refusal(loop), "Everything.chain.next[0].next[0]");
      assert.include(refusal(loop), "is nested too deep");
    });

    it("a value that contains itself twice, without following each of the 2^64 ways", () => {
      let reads = 0;
      const link = {
        get next() {
          if (++reads > 1000) throw new Error("It is followed again and again");
          return [link, link];
        },
      };
      const types = { Link: [{ name: "next", type: "Link[]" }] };
      const loop = { domain: {}, types, primaryType: "Link", message: link };
      assert.match(refusal(loop), /^Link(\.next\[0\]){32} is nested too deep$/);
    });

    it("the first of the values that are wrong", () => {
      assert.strictEqual(
        refusal(one("uint8[]", [1, 256, 257])),
        "Box.value[1] is not of type uint8",
      );
    });

    it("an array of more items than their words can be put together", () => {
      const items = Array.from({ length: 2 ** 23 }, () => 1);
      assert.strictEqual(refusal(one("uint8[]", items)), "Box.value has more than 8388607 items");
    });

    it("a type of 300,000 characters, in no time", () => {
      // Typed data comes from an app: a type that is slow to read would freeze the wallet. It takes a
      // few milliseconds, and minutes when each character is read again for each one before it.
      for (const type of [`B${"[]".repeat(150_000)}x`, `B${"[".repeat(300_000)}`]) {
        const start = performance.now();
        assert.include(refusal(one(type, 1)), "neither declared nor a type of Solidity");
        assert.isBelow(performance.now() - start, 2000);
      }
    });

    it("a reason for each: the types, the domain or a value", () => {
      const why = (data: unknown) => ok(Result.flip(TypedData.digest(data as never))).reason._tag;
      const types = { Box: [{ name: "value", type: "uint7" }] };
      for (const data of [
        { ...mail, types: undefined },
        { ...mail, types },
        { ...mail, primaryType: 1 },
        { ...mail, primaryType: "Letter" },
      ]) {
        assert.strictEqual(why(data), "InvalidDefinition");
      }
      for (const domain of [undefined, { ...mail.domain, chainID: 1 }]) {
        assert.strictEqual(why({ ...mail, domain }), "InvalidDomain");
      }
      for (const data of [
        undefined,
        { ...mail, message: undefined },
        mailWith({ contents: 1 }),
        { ...mail, domain: { chainId: -1n } },
      ]) {
        assert.strictEqual(why(data), "InvalidValue");
      }
    });

    it("typed data that is none", () => {
      for (const data of [null, undefined, 5, "mail", [], {}, { ...mail, domain: undefined }]) {
        assert.strictEqual(ok(Result.flip(TypedData.digest(data as never)))._tag, "TypedDataError");
      }
    });
  });
});
