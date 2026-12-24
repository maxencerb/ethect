import { assert, describe, it } from "@effect/vitest";
import { Effect, Result, Schema } from "effect";
import {
  keccak256,
  parseTransaction,
  serializeTransaction,
  type TransactionSerializable,
} from "viem";
import * as Rlp from "../../src/crypto/Rlp.ts";
import * as Secp256k1 from "../../src/crypto/Secp256k1.ts";
import type * as Signature from "../../src/crypto/Signature.ts";
import * as Transaction from "../../src/crypto/Transaction.ts";
import { type Address, type Hash, Hex, type Signer } from "../../src/index.ts";
import { Account, accounts, ok } from "./keys.ts";
import * as mined from "./mined.fixtures.ts";

const MAX_UINT256 = 2n ** 256n - 1n;
const MAX_UINT64 = 2n ** 64n - 1n;
const MAX_SAFE = Number.MAX_SAFE_INTEGER;

const upTo = (maximum: bigint) =>
  Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 0n, maximum }));
const Uint256 = upTo(MAX_UINT256);
const Uint64 = upTo(MAX_UINT64);
const Counter = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: MAX_SAFE }));

/** Every field a transaction of some type has. Each type takes the ones it lists. */
const Fields = Schema.Struct({
  chainId: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: MAX_SAFE })),
  nonce: Counter,
  gas: Uint64,
  // a deployment has no `to`
  to: Schema.UndefinedOr(Hex.sized(20)),
  value: Uint256,
  // any length, an odd number of digits included
  data: Hex.schema,
  gasPrice: Uint256,
  fees: Schema.Tuple([Uint256, Uint256]),
  accessList: Schema.Array(
    Schema.Struct({ address: Hex.sized(20), storageKeys: Schema.Array(Hex.sized(32)) }),
  ),
  maxFeePerBlobGas: Uint256,
  // the first byte of a versioned hash is its version, and 1 is the only one there is
  blobHashes: Schema.NonEmptyArray(Hex.sized(31)),
  authorizationList: Schema.NonEmptyArray(
    Schema.Struct({
      chainId: Uint256,
      address: Hex.sized(20),
      nonce: Uint64,
      yParity: Schema.Literals([0, 1]),
      r: Hex.sized(32),
      s: Hex.sized(32),
    }),
  ),
});

type Fields = typeof Fields.Type;

/** Who a transaction goes to when its type creates no contract. */
const someone = `0x${"5e".repeat(20)}` as Address.Address;

/** One transaction of each type from the same fields, with its type said and left to be found. */
const typed = (fields: Fields): ReadonlyArray<Transaction.Unsigned & { readonly type: string }> => {
  const { accessList, authorizationList, blobHashes, fees, gasPrice, maxFeePerBlobGas, ...call } =
    fields;
  const [maxPriorityFeePerGas, maxFeePerGas] = fees.toSorted((a, b) => (a < b ? -1 : 1));
  const base = { ...call, to: call.to as Address.Address | undefined };
  const list = accessList as NonNullable<Transaction.Unsigned["accessList"]>;
  const capped = { ...base, maxFeePerGas, maxPriorityFeePerGas, accessList: list };
  const held = { ...capped, to: base.to ?? someone };
  const authorizations = authorizationList.map((each) => ({
    ...each,
    address: each.address as Address.Address,
  }));
  const blobVersionedHashes = blobHashes.map((rest) => `0x01${rest.slice(2)}` as Hash.Hash);
  return [
    { ...base, type: "legacy", gasPrice },
    { ...base, type: "eip2930", gasPrice, accessList: list },
    { ...capped, type: "eip1559" },
    { ...held, type: "eip4844", maxFeePerBlobGas, blobVersionedHashes },
    { ...held, type: "eip7702", authorizationList: authorizations },
  ];
};

const ofEachType = (fields: Fields): ReadonlyArray<Transaction.Unsigned> =>
  typed(fields).flatMap(({ type, ...found }) => [{ ...found, type }, found]);

/**
 * The transaction as viem takes it. The chain id and the nonce of an authorization are numbers
 * there. It writes a bigint as well, and only then the greatest ones exactly.
 */
const toViem = (transaction: Transaction.Unsigned) =>
  transaction as unknown as TransactionSerializable;

/** Serialised, hashed and signed, a transaction is byte for byte what viem makes of it. */
const equalsViem = (transaction: Transaction.Unsigned, account: (typeof accounts)[number]) =>
  Effect.gen(function* () {
    const viem = toViem(transaction);
    const unsigned = serializeTransaction(viem);
    assert.strictEqual(ok(Transaction.serializeResult(transaction)), unsigned);
    const digest = ok(Transaction.digestResult(transaction));
    assert.strictEqual(digest, keccak256(unsigned));

    const signature = ok(Secp256k1.sign(digest, account.key));
    const raw = ok(Transaction.serializeResult(transaction, signature));
    assert.strictEqual(raw, yield* Effect.promise(() => account.viem.signTransaction(viem)));
    assert.strictEqual(ok(Transaction.hashResult(transaction, signature)), keccak256(raw));
  });

const transfer: Transaction.Unsigned = {
  chainId: 1,
  nonce: 9,
  to: "0x3535353535353535353535353535353535353535" as Address.Address,
  data: "0x",
  value: 10n ** 18n,
  gas: 21_000n,
};
const fees = { maxFeePerGas: 30n * 10n ** 9n, maxPriorityFeePerGas: 10n ** 9n };

/** The least every field can hold, with no `to`: a deployment that pays nothing. */
const least: Fields = {
  chainId: 1,
  nonce: 0,
  gas: 0n,
  to: undefined,
  value: 0n,
  data: "0x",
  gasPrice: 0n,
  fees: [0n, 0n],
  accessList: [],
  maxFeePerBlobGas: 0n,
  blobHashes: [`0x${"00".repeat(31)}`],
  authorizationList: [
    {
      chainId: 0n,
      address: `0x${"00".repeat(20)}`,
      nonce: 0n,
      yParity: 0,
      r: `0x${"00".repeat(32)}`,
      s: `0x${"00".repeat(32)}`,
    },
  ],
};

/** The greatest every field can hold. */
const greatest: Fields = {
  chainId: MAX_SAFE,
  nonce: MAX_SAFE,
  gas: MAX_UINT64,
  to: `0x${"ff".repeat(20)}`,
  value: MAX_UINT256,
  data: "0xff",
  gasPrice: MAX_UINT256,
  fees: [MAX_UINT256, MAX_UINT256],
  accessList: [{ address: `0x${"ff".repeat(20)}`, storageKeys: [`0x${"ff".repeat(32)}`] }],
  maxFeePerBlobGas: MAX_UINT256,
  blobHashes: [`0x${"ff".repeat(31)}`, `0x${"ff".repeat(31)}`],
  authorizationList: [
    {
      chainId: MAX_UINT256,
      address: `0x${"ff".repeat(20)}`,
      nonce: MAX_UINT64,
      yParity: 1,
      r: `0x${"ff".repeat(32)}`,
      s: `0x${"ff".repeat(32)}`,
    },
  ],
};

/** The fields that make a transaction one of blobs, and one of accounts that take code. */
const only = {
  maxFeePerBlobGas: 1n,
  blobVersionedHashes: [`0x01${"00".repeat(31)}` as Hash.Hash],
  authorizationList: [
    {
      chainId: 0n,
      address: someone,
      nonce: 1n,
      yParity: 1,
      r: "0x1" as Hex.Hex,
      s: "0x02" as Hex.Hex,
    },
  ],
};
const [entry] = only.authorizationList;
const blobs = { maxFeePerBlobGas: 1n, blobVersionedHashes: only.blobVersionedHashes };

const failure = (result: Result.Result<unknown, Transaction.Error>) => ok(Result.flip(result));

describe("Transaction", () => {
  it.effect.prop(
    "serialises, hashes and signs each type as viem does",
    [Fields, Account],
    ([fields, index]) =>
      Effect.forEach(ofEachType(fields), (transaction) =>
        equalsViem(transaction, accounts[index]!),
      ),
  );

  it.effect.each([
    ["least", least],
    ["greatest", greatest],
  ] as const)("holds the %s value of every field", ([, fields]) =>
    Effect.forEach(ofEachType(fields), (transaction) => equalsViem(transaction, accounts[0]!)),
  );

  it("signs what EIP-155 gives as its example", () => {
    const transaction = { ...transfer, gasPrice: 20n * 10n ** 9n };
    assert.strictEqual(
      ok(Transaction.serializeResult(transaction)),
      "0xec098504a817c800825208943535353535353535353535353535353535353535880de0b6b3a764000080018080",
    );
    assert.strictEqual(
      ok(Transaction.digestResult(transaction)),
      "0xdaf5a779ae972f972197303d7b574746c7ef83eadac0f2791ad23db92e4c8e53",
    );
    // the signature of the example, whose `v` is 37
    const signature = {
      r: 18515461264373351373200002665853028612451056578545711640558177340181847433846n,
      s: 46948507304638947509940763649030358759909902576025900602547168820602576006531n,
      yParity: 0,
    } as const;
    assert.strictEqual(
      ok(Transaction.serializeResult(transaction, signature)),
      "0xf86c098504a817c800825208943535353535353535353535353535353535353535880de0b6b3a76400008025a028ef61340bd939bc2195fe537567866003e1a15d3c71ff63e1590620aa636276a067cbe9d8997f761aecb703304b3800ccf555c9f3dc64214b297fb1966a3b6d83",
    );
    // and its sender
    assert.strictEqual(
      ok(Secp256k1.recover(ok(Transaction.digestResult(transaction)), signature)),
      "0x9d8a62f656a8d1615c1294fd71e9cfb3e4855a4f",
    );
  });

  it("goes from a transaction to its hash, and back to who signed it", () => {
    const { address, key } = accounts[3]!;
    const unsigned = { ...transfer, ...fees };
    const digest = ok(Transaction.digestResult(unsigned));
    const signature = ok(Secp256k1.sign(digest, key));
    assert.match(ok(Transaction.hashResult(unsigned, signature)), /^0x[0-9a-f]{64}$/);
    assert.strictEqual(ok(Secp256k1.recover(digest, signature)), address);
  });

  it("takes what an account is asked to sign as it is: the call, then its fields", () => {
    const asked: Signer.Unsigned = {
      to: transfer.to,
      data: "0x",
      value: 1n,
      nonce: 7,
      gas: 21_000n,
      chainId: 1,
      ...fees,
    };
    assert.strictEqual(
      ok(Transaction.serializeResult(asked)),
      ok(Transaction.serializeResult({ ...transfer, ...fees, value: 1n, nonce: 7 })),
    );
  });

  it("chooses the type from the fees", () => {
    const firstByte = (transaction: Transaction.Unsigned) =>
      parseInt(ok(Transaction.serializeResult(transaction)).slice(2, 4), 16);
    assert.strictEqual(firstByte({ ...transfer, ...fees }), 2);
    assert.strictEqual(firstByte({ ...transfer, ...fees, accessList: [] }), 2);
    assert.strictEqual(firstByte({ ...transfer, gasPrice: 1n, accessList: [] }), 1);
    // a legacy transaction has no envelope: it starts as a list does
    assert.isAtLeast(firstByte({ ...transfer, gasPrice: 1n }), 0xc0);
    // a type that is said is the one used
    assert.strictEqual(firstByte({ ...transfer, gasPrice: 1n, type: "eip2930" }), 1);
    assert.strictEqual(firstByte({ ...transfer, ...fees, type: undefined }), 2);
    // what only one type has is that type
    const { blobVersionedHashes, maxFeePerBlobGas, authorizationList } = only;
    assert.strictEqual(
      firstByte({ ...transfer, ...fees, blobVersionedHashes, maxFeePerBlobGas }),
      3,
    );
    assert.strictEqual(firstByte({ ...transfer, ...fees, authorizationList }), 4);
  });

  it.each(["0x7e", "deposit", "", "EIP1559", "toString"])(
    "does not serialise the type %j",
    (type) => {
      for (const result of [
        Transaction.serializeResult({ ...transfer, ...fees, type }),
        Transaction.digestResult({ ...transfer, ...fees, type }),
      ]) {
        const { message, reason } = failure(result);
        assert.strictEqual(reason._tag, "UnsupportedType");
        assert.include(message, `type ${type} `);
        assert.include(message, "legacy, eip2930, eip1559, eip4844, eip7702");
      }
    },
  );

  it.each<readonly [name: string, fields: Partial<Transaction.Unsigned>, named: string]>([
    ["no nonce", { ...fees, nonce: undefined }, "nonce is missing"],
    ["no gas limit", { ...fees, gas: undefined }, "gas is missing"],
    ["no fee at all", {}, "maxPriorityFeePerGas is missing"],
    ["a fee cap and no tip", { maxFeePerGas: 1n }, "maxPriorityFeePerGas is missing"],
    ["a tip and no fee cap", { maxPriorityFeePerGas: 1n }, "maxFeePerGas is missing"],
    ["a tip above the fee cap", { maxFeePerGas: 1n, maxPriorityFeePerGas: 2n }, "is above"],
    ["no gas price, when legacy", { type: "legacy" }, "gasPrice is missing"],
    ["no gas price, when eip2930", { type: "eip2930" }, "gasPrice is missing"],
    ["a gas price and a fee cap", { ...fees, gasPrice: 1n }, "gasPrice is not a field"],
    [
      "a fee cap, when legacy",
      { type: "legacy", gasPrice: 1n, maxFeePerGas: 1n },
      "maxFeePerGas is not a field of a transaction of type legacy",
    ],
    [
      "an access list, when legacy",
      { type: "legacy", gasPrice: 1n, accessList: [] },
      "accessList is not a field of a transaction of type legacy",
    ],
    [
      "a tip, when eip2930",
      { type: "eip2930", gasPrice: 1n, maxPriorityFeePerGas: 1n },
      "maxPriorityFeePerGas is not a field of a transaction of type eip2930",
    ],
    ["a chain id of zero", { ...fees, chainId: 0 }, "chainId is not a positive integer: 0"],
    ["a negative chain id", { ...fees, chainId: -1 }, "chainId"],
    ["a chain id that is no integer", { ...fees, chainId: 1.5 }, "chainId"],
    ["a chain id that is no number", { ...fees, chainId: Number.NaN }, "chainId"],
    ["a chain id too big to be exact", { ...fees, chainId: 2 ** 53 }, "chainId"],
    ["a negative nonce", { ...fees, nonce: -1 }, "nonce"],
    ["a nonce that is no integer", { ...fees, nonce: 0.5 }, "nonce"],
    ["a nonce that is infinite", { ...fees, nonce: Number.POSITIVE_INFINITY }, "nonce"],
    ["a negative value", { ...fees, value: -1n }, "value"],
    ["a value above 256 bits", { ...fees, value: MAX_UINT256 + 1n }, "value"],
    ["a negative gas limit", { ...fees, gas: -1n }, "gas"],
    ["a gas limit above 64 bits", { ...fees, gas: MAX_UINT64 + 1n }, "gas"],
    ["a fee cap above 256 bits", { ...fees, maxFeePerGas: MAX_UINT256 + 1n }, "maxFeePerGas"],
    ["a negative gas price", { gasPrice: -1n }, "gasPrice"],
    ["a to of 19 bytes", { ...fees, to: `0x${"11".repeat(19)}` as Address.Address }, "to is not"],
    ["a to that is not hex", { ...fees, to: "vitalik.eth" as Address.Address }, "to is not"],
    ["data that is not hex", { ...fees, data: "0xzz" }, "data is not hex"],
    [
      "an access list with an address of 21 bytes",
      {
        ...fees,
        accessList: [{ address: `0x${"11".repeat(21)}` as Address.Address, storageKeys: [] }],
      },
      "accessList[0].address",
    ],
    [
      "an access list with a storage key of 31 bytes",
      {
        ...fees,
        accessList: [
          { address: transfer.to!, storageKeys: [] },
          { address: transfer.to!, storageKeys: [`0x${"11".repeat(32)}`, `0x${"11".repeat(31)}`] },
        ],
      },
      "accessList[1].storageKeys[1]",
    ],
    ["no chain id", { ...fees, chainId: undefined }, "chainId is missing"],
    ["no blob", { ...fees, type: "eip4844", maxFeePerBlobGas: 1n }, "blobVersionedHashes is miss"],
    [
      "an empty list of blobs",
      { ...fees, blobVersionedHashes: [] },
      "blobVersionedHashes is empty",
    ],
    [
      "blobs and no cap for their gas",
      { ...fees, blobVersionedHashes: only.blobVersionedHashes },
      "maxFeePerBlobGas is missing",
    ],
    ["blobs that create a contract", { ...fees, ...blobs, to: undefined }, "to is missing"],
    [
      "a versioned hash of 31 bytes",
      { ...fees, ...blobs, blobVersionedHashes: [`0x${"01".repeat(31)}` as Hash.Hash] },
      "blobVersionedHashes[0]",
    ],
    [
      "a versioned hash of another version",
      { ...fees, ...blobs, blobVersionedHashes: [`0x02${"01".repeat(31)}` as Hash.Hash] },
      "blobVersionedHashes[0] is no versioned hash, which starts with 0x01",
    ],
    [
      "a cap for blob gas and no blob",
      { ...fees, maxFeePerBlobGas: 1n },
      "maxFeePerBlobGas is not",
    ],
    ["no authorization", { ...fees, type: "eip7702" }, "authorizationList is missing"],
    ["an empty list of them", { ...fees, authorizationList: [] }, "authorizationList is empty"],
    [
      "authorizations that create a contract",
      { ...fees, authorizationList: only.authorizationList, to: undefined },
      "to is missing",
    ],
    [
      "blobs and authorizations",
      { ...fees, ...only },
      "authorizationList is not a field of a transaction of type eip4844",
    ],
    [
      "an authorization with a negative nonce",
      { ...fees, authorizationList: [entry!, { ...entry!, nonce: -1n }] },
      "authorizationList[1].nonce",
    ],
    [
      "an authorization with a nonce above 64 bits",
      { ...fees, authorizationList: [{ ...entry!, nonce: MAX_UINT64 + 1n }] },
      "authorizationList[0].nonce",
    ],
    [
      "an authorization for a chain above 256 bits",
      { ...fees, authorizationList: [{ ...entry!, chainId: MAX_UINT256 + 1n }] },
      "authorizationList[0].chainId",
    ],
    [
      "an authorization with a parity above 8 bits",
      { ...fees, authorizationList: [{ ...entry!, yParity: 256 }] },
      "authorizationList[0].yParity",
    ],
    [
      "an authorization whose r is longer than 32 bytes",
      { ...fees, authorizationList: [{ ...entry!, r: `0x${"11".repeat(33)}` }] },
      "authorizationList[0].r",
    ],
    [
      "an authorization whose s is not hex",
      { ...fees, authorizationList: [{ ...entry!, s: "0xzz" }] },
      "authorizationList[0].s",
    ],
  ])("refuses %s, and names it", (_, fields, named) => {
    for (const result of [
      Transaction.serializeResult({ ...transfer, ...fields }),
      Transaction.digestResult({ ...transfer, ...fields }),
    ]) {
      const { message, reason } = failure(result);
      assert.strictEqual(reason._tag, "InvalidField");
      assert.include(message, named);
    }
  });

  it("refuses a signature that is no pair of integers", () => {
    const transaction = { ...transfer, ...fees };
    for (const scalars of [
      { r: -1n, s: 1n },
      { r: 1n, s: MAX_UINT256 + 1n },
      // none is zero: a legacy transaction with both is one that is not signed yet
      { r: 0n, s: 1n },
      { r: 1n, s: 0n },
      { r: 0n, s: 0n },
    ]) {
      const signature = { ...scalars, yParity: 0 } as const;
      for (const result of [
        Transaction.serializeResult(transaction, signature),
        Transaction.serializeResult({ ...transfer, gasPrice: 1n }, signature),
        Transaction.hashResult(transaction, signature),
      ]) {
        assert.strictEqual(failure(result).reason._tag, "InvalidField");
      }
    }
  });

  it("quotes the first hundred characters of what it refuses, and no more", () => {
    const long = `0x${"zz".repeat(10_000)}` as Hex.Hex;
    for (const result of [
      Transaction.parseResult(long),
      Transaction.parseResult(`0x${"1".repeat(20_001)}`),
      Transaction.serializeResult({ ...transfer, ...fees, to: long as Address.Address }),
      Transaction.serializeResult({ ...transfer, ...fees, value: 10n ** 10_000n }),
      Transaction.serializeResult({ ...transfer, ...fees, type: long }),
      Transaction.serializeResult({
        ...transfer,
        ...fees,
        maxPriorityFeePerGas: 10n ** 10_000n,
      }),
      Transaction.serializeResult({
        ...transfer,
        ...fees,
        authorizationList: [{ ...entry!, r: long }],
      }),
    ]) {
      const { message } = failure(result);
      assert.isBelow(message.length, 300);
      assert.include(message, "…");
    }
  });

  it("writes the scalars of an authorization the same, whatever zeros they start with", () => {
    const written = (r: Hex.Hex, s: Hex.Hex) =>
      ok(
        Transaction.serializeResult({
          ...transfer,
          ...fees,
          authorizationList: [{ ...entry!, r, s }],
        }),
      );
    const least = written("0x1", "0x0");
    assert.strictEqual(written("0x01", "0x"), least);
    assert.strictEqual(written(`0x${"1".padStart(64, "0")}`, `0x${"0".repeat(64)}`), least);
    assert.strictEqual(written("0xABC", "0x0"), written("0x0abc", "0x00"));
  });
});

/** What a transaction is once read: its type named, its lists there, and its hex in lowercase. */
const read = ({ data, to, ...transaction }: Transaction.Unsigned & { readonly type: string }) => {
  const lower = (value: unknown): unknown =>
    typeof value === "string"
      ? value.toLowerCase()
      : Array.isArray(value)
        ? value.map(lower)
        : typeof value === "object" && value !== null
          ? Object.fromEntries(Object.entries(value).map(([name, each]) => [name, lower(each)]))
          : value;
  const { authorizationList, ...rest } = transaction;
  const scalar = (hex: Hex.Hex) => `0x${BigInt(hex).toString(16)}`;
  return {
    ...(lower(rest) as object),
    to: lower(to),
    // half a byte is read as the byte it was written as
    data: Hex.fromBytes(ok(Hex.toBytesResult(data))),
    ...(authorizationList !== undefined && {
      authorizationList: authorizationList.map(({ r, s, ...each }) => ({
        ...(lower(each) as object),
        r: scalar(r),
        s: scalar(s),
      })),
    }),
  };
};

/** What viem reads in the same bytes. A field that is zero or empty is one it leaves out. */
const agreesWithViem = ({ signature, transaction }: Transaction.Parsed, raw: Hex.Hex) => {
  const viem = parseTransaction(raw as `0x02${string}`) as Record<string, unknown>;
  const signed = signature && {
    r: `0x${signature.r.toString(16).padStart(64, "0")}`,
    s: `0x${signature.s.toString(16).padStart(64, "0")}`,
    yParity: signature.yParity,
  };
  const ours: Record<string, unknown> = { ...transaction, ...signed };
  const { v: _, r, s, authorizationList, ...rest } = viem;
  for (const [name, value] of Object.entries(rest)) {
    assert.deepStrictEqual(ours[name], value, name);
  }
  for (const [name, value] of Object.entries({ r, s })) {
    if (value !== undefined)
      assert.strictEqual(BigInt(value as string), BigInt(ours[name] as string));
  }
  assert.strictEqual(transaction.authorizationList?.length, (authorizationList as [])?.length);
  for (const [name, value] of Object.entries(transaction)) {
    if (name in viem || value === undefined) continue;
    assert.isTrue(
      value === 0 || value === 0n || value === "0x" || (value as []).length === 0,
      name,
    );
  }
};

/** Why bytes are no transaction. */
const refusal = (raw: Hex.Hex) => {
  const { message, reason } = failure(Transaction.parseResult(raw));
  assert.strictEqual(reason._tag, "InvalidBytes", raw.slice(0, 40));
  return message;
};

describe("Transaction.parse", () => {
  it.prop(
    "reads what serialize writes, signed or not, and writes it again",
    [Fields, Account],
    ([fields, index]) => {
      for (const transaction of typed(fields)) {
        const unsigned = ok(Transaction.serializeResult(transaction));
        const bare = ok(Transaction.parseResult(unsigned));
        assert.deepStrictEqual(bare, {
          transaction: read(transaction) as never,
          signature: undefined,
        });

        const { address, key } = accounts[index]!;
        const signature = ok(Secp256k1.sign(ok(Transaction.digestResult(transaction)), key));
        const raw = ok(Transaction.serializeResult(transaction, signature));
        const parsed = ok(Transaction.parseResult(raw));
        assert.deepStrictEqual(parsed.transaction, bare.transaction);
        assert.deepStrictEqual({ ...parsed.signature }, { ...signature });
        assert.strictEqual(
          ok(Transaction.serializeResult(parsed.transaction, parsed.signature)),
          raw,
        );
        assert.strictEqual(ok(Transaction.senderResult(raw)), address);
      }
    },
  );

  describe.each(Object.entries(mined))("a mined transaction: %s", (type, { from, hash, raw }) => {
    const parsed = ok(Transaction.parseResult(raw));
    const { signature, transaction } = parsed;

    it("is read as viem reads it, and written back to its bytes", () => {
      assert.strictEqual(transaction.type, type === "frontier" ? "legacy" : type);
      assert.strictEqual(transaction.chainId, type === "frontier" ? undefined : 1);
      agreesWithViem(parsed, raw);
      assert.strictEqual(ok(Transaction.serializeResult(transaction, signature)), raw);
    });

    it("has the hash and the sender a node gives it", () => {
      assert.strictEqual(ok(Transaction.hashResult(transaction, signature!)), hash);
      assert.strictEqual(ok(Transaction.senderResult(raw)), from);
    });

    it("is what its account signed, read alone", () => {
      const unsigned = ok(Transaction.serializeResult(transaction));
      assert.strictEqual(keccak256(unsigned), ok(Transaction.digestResult(transaction)));
      const alone = ok(Transaction.parseResult(unsigned));
      assert.deepStrictEqual(alone, { transaction, signature: undefined });
    });

    it("is refused when it is cut, or goes on", () => {
      for (let end = 2; end < Math.min(raw.length, 400); end += 2)
        refusal(raw.slice(0, end) as Hex.Hex);
      refusal(`${raw}00`);
    });

    it("is never read as what would be written another way", () => {
      const bytes = ok(Hex.toBytesResult(raw));
      let read = 0;
      for (let at = 0; at < Math.min(bytes.length, 300); at++) {
        for (const flipped of [0x01, 0x80, bytes[at]!]) {
          const changed = Hex.fromBytes(bytes.with(at, bytes[at]! ^ flipped));
          const result = Transaction.parseResult(changed);
          if (Result.isFailure(result)) continue;
          read++;
          const { signature, transaction } = result.success;
          assert.strictEqual(ok(Transaction.serializeResult(transaction, signature)), changed);
        }
      }
      assert.isAbove(read, 0);
    });
  });

  it("gives the sender EIP-155 gives", () => {
    const raw =
      "0xf86c098504a817c800825208943535353535353535353535353535353535353535880de0b6b3a76400008025a028ef61340bd939bc2195fe537567866003e1a15d3c71ff63e1590620aa636276a067cbe9d8997f761aecb703304b3800ccf555c9f3dc64214b297fb1966a3b6d83";
    assert.strictEqual(
      ok(Transaction.senderResult(raw)),
      "0x9d8a62f656a8d1615c1294fd71e9cfb3e4855a4f",
    );
  });

  const list = (...items: ReadonlyArray<Rlp.Item>) => items;
  const of = (type: number | undefined, items: Rlp.Item): Hex.Hex =>
    Hex.fromBytes(Rlp.encode(items, type === undefined ? Uint8Array.of() : Uint8Array.of(type)));
  const byte = (value: number) => Uint8Array.of(value);
  const none = Uint8Array.of();
  const to = new Uint8Array(20).fill(0x35);
  // the fields of a transfer: legacy, then those of every type since EIP-1559
  const legacy = [none, byte(1), byte(2), to, none, none];
  const capped = [byte(1), none, byte(1), byte(2), byte(3), to, none, none, list()];
  const tuple = [byte(1), to, none, none, byte(1), byte(1)];

  it.each<readonly [name: string, raw: Hex.Hex, why: string]>([
    ["no byte", "0x", "no bytes"],
    ["what is not hex", "0xzz", "hex"],
    ["half a byte", "0x2c0", "two digits for each byte, got 0x2c0"],
    ["a type with nothing after it", "0x02", "no bytes"],
    ["bytes that are no list", "0x0283646f67", "bytes"],
    ["a first byte that is no type and no list", "0x83646f67", "neither a type nor a list"],
    ["a list too short", of(2, capped.slice(1)), "a list of 8"],
    ["a list too long", of(2, [...capped, none]), "a list of 10"],
    ["a list where bytes are", of(2, capped.with(1, list())), "nonce is a list"],
    ["bytes where a list is", of(2, capped.with(8, none)), "accessList is not a list"],
    ["a number that starts with a zero", of(2, capped.with(1, byte(0))), "nonce is a number that"],
    [
      "a number of 33 bytes",
      of(2, capped.with(6, new Uint8Array(33).fill(1))),
      "value is a number",
    ],
    ["a nonce no number holds", of(2, capped.with(1, new Uint8Array(8).fill(1))), "nonce is"],
    ["a to of 19 bytes", of(2, capped.with(5, to.subarray(1))), "to is 19 bytes"],
    ["a chain id of zero", of(2, capped.with(0, none)), "chainId is not a positive integer"],
    ["a tip above its cap", of(2, capped.with(2, byte(9))), "is above maxFeePerGas"],
    ["a gas limit of 9 bytes", of(2, capped.with(4, new Uint8Array(9).fill(1))), "8 is the most"],
    ["a parity of 2", of(2, [...capped, byte(2), byte(1), byte(1)]), "yParity is 2"],
    ["a v no signature has", of(undefined, [...legacy, byte(29), byte(1), byte(1)]), "v is 29"],
    ["a signature whose r is zero", of(2, [...capped, none, none, byte(1)]), "is zero"],
    ["a signature whose s is zero", of(2, [...capped, none, byte(1), none]), "is zero"],
    ["a signature of two zeros", of(2, [...capped, none, none, none]), "is zero"],
    ["a v and an s without r", of(undefined, [...legacy, byte(37), none, byte(1)]), "is zero"],
    ["a v and an r without s", of(undefined, [...legacy, byte(37), byte(1), none]), "is zero"],
    ["a v for the chain zero", of(undefined, [...legacy, byte(35), byte(1), byte(1)]), "chainId"],
    ["an access list with a bare address", of(2, capped.with(8, [to])), "accessList[0] is not"],
    [
      "an access list with a key of 31 bytes",
      of(2, capped.with(8, [[to, [new Uint8Array(31)]]])),
      "accessList[0].storageKeys[0] is 31 bytes",
    ],
    ["no blob", of(3, [...capped, byte(1), list()]), "blobVersionedHashes is empty"],
    ["no authorization", of(4, [...capped, list()]), "authorizationList is empty"],
    ["an authorization of 5", of(4, [...capped, [tuple.slice(1)]]), "authorizationList[0] is not"],
    [
      "an authorization with a nonce of 9 bytes",
      of(4, [...capped, [tuple.with(2, new Uint8Array(9).fill(1))]]),
      "authorizationList[0].nonce is a number of 9 bytes",
    ],
    [
      "an authorization with a parity of 2 bytes",
      of(4, [...capped, [tuple.with(3, new Uint8Array(2).fill(1))]]),
      "authorizationList[0].yParity is a number of 2 bytes",
    ],
    [
      "a versioned hash of another version",
      of(3, [...capped, byte(1), [new Uint8Array(32).fill(2)]]),
      "blobVersionedHashes[0] is no versioned hash, which starts with 0x01",
    ],
    [
      "authorizations that create a contract",
      of(4, [...capped.with(5, none), [tuple]]),
      "to is missing",
    ],
  ])("refuses %s", (_, raw, why) => {
    assert.include(refusal(raw), why);
  });

  it("refuses the blobs of a transaction, which no block has", () => {
    // on its way to a node, it is the list of the transaction, then its blobs and their proofs
    const body = [...capped, byte(1), [new Uint8Array(32).fill(1)], none, byte(1), byte(1)];
    assert.include(refusal(of(3, [body, byte(1), [], [], []])), "Blob.detach takes them apart");
    assert.isTrue(Result.isSuccess(Transaction.parseResult(of(3, body))));
  });

  it.each(["0x00c0", "0x05c0", "0x7ec0"] as const)("does not read the type of %s", (raw) => {
    const { message, reason } = failure(Transaction.parseResult(raw));
    assert.strictEqual(reason._tag, "UnsupportedType");
    assert.include(message, `type ${raw.slice(0, 4)} `);
  });

  it("finds no sender in a transaction that is not signed", () => {
    const error = ok(
      Result.flip(
        Transaction.senderResult(ok(Transaction.serializeResult({ ...transfer, ...fees }))),
      ),
    );
    assert.strictEqual(error._tag === "TransactionError" && error.reason._tag, "InvalidBytes");
    assert.include(error.message, "not signed");
  });

  /** The same signature with its other `s`: the same key gives both. */
  const mirrored = ({ r, s, yParity }: Signature.Signature): Signature.Signature => ({
    r,
    s: Secp256k1.order - s,
    yParity: yParity === 0 ? 1 : 0,
  });

  it.each(Object.entries(mined).filter(([type]) => type !== "frontier"))(
    "finds none when s is in the upper half, which no block takes: %s",
    (_, { raw }) => {
      const { signature, transaction } = ok(Transaction.parseResult(raw));
      const other = ok(Transaction.serializeResult(transaction, mirrored(signature!)));
      const error = ok(Result.flip(Transaction.senderResult(other)));
      assert.strictEqual(error._tag, "SignatureError");
      assert.include(error.message, "upper half");
      // the bytes are read all the same, for whoever wants to know what they say
      assert.deepStrictEqual(ok(Transaction.parseResult(other)).transaction, transaction);
    },
  );

  it("finds it in a transaction without a chain, whichever s it has", () => {
    // a block from before Homestead may hold the upper one
    const { from, raw } = mined.frontier;
    const { signature, transaction } = ok(Transaction.parseResult(raw));
    const half = Secp256k1.order / 2n;
    const other = mirrored(signature!);
    assert.notStrictEqual(signature!.s > half, other.s > half);
    for (const each of [signature!, other]) {
      const bytes = ok(Transaction.serializeResult(transaction, each));
      assert.strictEqual(ok(Transaction.senderResult(bytes)), from);
    }
  });

  it("finds it when s is the greatest a chain takes", () => {
    // half of the order is in the lower half, and one more is not
    const at = (s: bigint) => {
      const signature = { r: 1n, s, yParity: 0 } as const;
      return Transaction.senderResult(
        ok(Transaction.serializeResult({ ...transfer, ...fees }, signature)),
      );
    };
    assert.isTrue(Result.isSuccess(at(Secp256k1.order / 2n)));
    assert.include(ok(Result.flip(at(Secp256k1.order / 2n + 1n))).message, "upper half");
  });

  it("finds none in a signature no key gave", () => {
    const signature = { r: MAX_UINT256, s: 1n, yParity: 0 } as const;
    const raw = ok(Transaction.serializeResult({ ...transfer, ...fees }, signature));
    assert.strictEqual(ok(Result.flip(Transaction.senderResult(raw)))._tag, "SignatureError");
  });
});

describe("as an Effect", () => {
  it.effect("each function gives what its Result does", () =>
    Effect.gen(function* () {
      const { from, hash, raw } = mined.eip7702;
      const { signature, transaction } = yield* Transaction.parse(raw);
      assert.strictEqual(yield* Transaction.serialize(transaction, signature), raw);
      assert.strictEqual(yield* Transaction.hash(transaction, signature!), hash);
      assert.strictEqual(yield* Transaction.sender(raw), from);
      assert.strictEqual(
        yield* Transaction.digest(transaction),
        ok(Transaction.digestResult(transaction)),
      );
    }),
  );

  it.effect("and fails as it does", () =>
    Effect.gen(function* () {
      const wrong = { ...transfer, ...fees, nonce: -1 };
      const signature = { r: 1n, s: 1n, yParity: 0 } as const;
      const reasons = yield* Effect.all([
        Effect.flip(Transaction.serialize(wrong)),
        Effect.flip(Transaction.digest(wrong)),
        Effect.flip(Transaction.hash(wrong, signature)),
        Effect.flip(Transaction.parse("0x02")),
        Effect.flip(Transaction.sender("0x05c0")),
      ]);
      assert.deepStrictEqual(
        reasons.map((error) => error._tag === "TransactionError" && error.reason._tag),
        ["InvalidField", "InvalidField", "InvalidField", "InvalidBytes", "UnsupportedType"],
      );
    }),
  );
});
