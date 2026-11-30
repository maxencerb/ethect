import { assert, describe, it } from "@effect/vitest";
import { Effect, Result, Schema } from "effect";
import { keccak256, serializeTransaction, type TransactionSerializable } from "viem";
import * as Secp256k1 from "../../src/crypto/Secp256k1.ts";
import * as Transaction from "../../src/crypto/Transaction.ts";
import { type Address, Hex, type Signer } from "../../src/index.ts";
import { Account, accounts, ok } from "./keys.ts";

const MAX_UINT256 = 2n ** 256n - 1n;
const MAX_SAFE = Number.MAX_SAFE_INTEGER;

const Uint256 = Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 0n, maximum: MAX_UINT256 }));
const Counter = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: MAX_SAFE }));

/** Every field a transaction of some type has. Each type takes the ones it lists. */
const Fields = Schema.Struct({
  chainId: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: MAX_SAFE })),
  nonce: Counter,
  gas: Uint256,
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
});

type Fields = typeof Fields.Type;

/** One transaction of each type from the same fields, with its type said and left to be found. */
const ofEachType = ({ accessList, fees, gasPrice, ...call }: Fields) => {
  const [maxPriorityFeePerGas, maxFeePerGas] = fees.toSorted((a, b) => (a < b ? -1 : 1));
  const base = { ...call, to: call.to as Address.Address | undefined };
  const list = accessList as NonNullable<Transaction.Unsigned["accessList"]>;
  const typed: ReadonlyArray<Transaction.Unsigned & { readonly type: string }> = [
    { ...base, type: "legacy", gasPrice },
    { ...base, type: "eip2930", gasPrice, accessList: list },
    { ...base, type: "eip1559", maxFeePerGas, maxPriorityFeePerGas, accessList: list },
  ];
  return typed.flatMap(({ type, ...found }) => [{ ...found, type }, found]);
};

/** Serialised, hashed and signed, a transaction is byte for byte what viem makes of it. */
const equalsViem = (transaction: Transaction.Unsigned, account: (typeof accounts)[number]) =>
  Effect.gen(function* () {
    const viem = transaction as TransactionSerializable;
    const unsigned = serializeTransaction(viem);
    assert.strictEqual(ok(Transaction.serialize(transaction)), unsigned);
    const digest = ok(Transaction.digest(transaction));
    assert.strictEqual(digest, keccak256(unsigned));

    const signature = ok(Secp256k1.sign(digest, account.key));
    const raw = ok(Transaction.serialize(transaction, signature));
    assert.strictEqual(raw, yield* Effect.promise(() => account.viem.signTransaction(viem)));
    assert.strictEqual(ok(Transaction.hash(raw)), keccak256(raw));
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
};

/** The greatest every field can hold. */
const greatest: Fields = {
  chainId: MAX_SAFE,
  nonce: MAX_SAFE,
  gas: MAX_UINT256,
  to: `0x${"ff".repeat(20)}`,
  value: MAX_UINT256,
  data: "0xff",
  gasPrice: MAX_UINT256,
  fees: [MAX_UINT256, MAX_UINT256],
  accessList: [{ address: `0x${"ff".repeat(20)}`, storageKeys: [`0x${"ff".repeat(32)}`] }],
};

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
      ok(Transaction.serialize(transaction)),
      "0xec098504a817c800825208943535353535353535353535353535353535353535880de0b6b3a764000080018080",
    );
    assert.strictEqual(
      ok(Transaction.digest(transaction)),
      "0xdaf5a779ae972f972197303d7b574746c7ef83eadac0f2791ad23db92e4c8e53",
    );
    // the signature of the example, whose `v` is 37
    const signature = {
      r: 18515461264373351373200002665853028612451056578545711640558177340181847433846n,
      s: 46948507304638947509940763649030358759909902576025900602547168820602576006531n,
      yParity: 0,
    } as const;
    assert.strictEqual(
      ok(Transaction.serialize(transaction, signature)),
      "0xf86c098504a817c800825208943535353535353535353535353535353535353535880de0b6b3a76400008025a028ef61340bd939bc2195fe537567866003e1a15d3c71ff63e1590620aa636276a067cbe9d8997f761aecb703304b3800ccf555c9f3dc64214b297fb1966a3b6d83",
    );
    // and its sender
    assert.strictEqual(
      ok(Secp256k1.recover(ok(Transaction.digest(transaction)), signature)),
      "0x9d8a62f656a8d1615c1294fd71e9cfb3e4855a4f",
    );
  });

  it("goes from a transaction to its hash, and back to who signed it", () => {
    const { address, key } = accounts[3]!;
    const unsigned = { ...transfer, ...fees };
    const digest = ok(Transaction.digest(unsigned));
    const signature = ok(Secp256k1.sign(digest, key));
    const raw = ok(Transaction.serialize(unsigned, signature));
    assert.match(ok(Transaction.hash(raw)), /^0x[0-9a-f]{64}$/);
    assert.strictEqual(ok(Secp256k1.recover(digest, signature)), address);
  });

  it("takes what an account is asked to sign: its fields, then what was decided", () => {
    const asked: Signer.Unsigned = {
      to: transfer.to,
      data: "0x",
      value: 1n,
      nonce: 7,
      gas: 21_000n,
      chainId: 1,
      // the nonce and the gas of the fields are the ones asked for, not the ones decided
      fields: { ...fees, nonce: undefined, gas: 1n },
    };
    assert.strictEqual(
      ok(Transaction.serialize({ ...asked.fields, ...asked })),
      ok(Transaction.serialize({ ...transfer, ...fees, value: 1n, nonce: 7 })),
    );
  });

  it("chooses the type from the fees", () => {
    const firstByte = (transaction: Transaction.Unsigned) =>
      parseInt(ok(Transaction.serialize(transaction)).slice(2, 4), 16);
    assert.strictEqual(firstByte({ ...transfer, ...fees }), 2);
    assert.strictEqual(firstByte({ ...transfer, ...fees, accessList: [] }), 2);
    assert.strictEqual(firstByte({ ...transfer, gasPrice: 1n, accessList: [] }), 1);
    // a legacy transaction has no envelope: it starts as a list does
    assert.isAtLeast(firstByte({ ...transfer, gasPrice: 1n }), 0xc0);
    // a type that is said is the one used
    assert.strictEqual(firstByte({ ...transfer, gasPrice: 1n, type: "eip2930" }), 1);
    assert.strictEqual(firstByte({ ...transfer, ...fees, type: undefined }), 2);
  });

  it.each(["eip4844", "eip7702", "0x7e", "deposit", "", "EIP1559"])(
    "does not serialise the type %j",
    (type) => {
      for (const result of [
        Transaction.serialize({ ...transfer, ...fees, type }),
        Transaction.digest({ ...transfer, ...fees, type }),
      ]) {
        const { message, reason } = failure(result);
        assert.strictEqual(reason, "UnsupportedType");
        assert.include(message, `type ${type} `);
        assert.include(message, "legacy, eip2930, eip1559");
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
  ])("refuses %s, and names it", (_, fields, named) => {
    for (const result of [
      Transaction.serialize({ ...transfer, ...fields }),
      Transaction.digest({ ...transfer, ...fields }),
    ]) {
      const { message, reason } = failure(result);
      assert.strictEqual(reason, "InvalidField");
      assert.include(message, named);
    }
  });

  it("refuses a signature that is no pair of integers", () => {
    const transaction = { ...transfer, ...fees };
    for (const scalars of [
      { r: -1n, s: 1n },
      { r: 1n, s: MAX_UINT256 + 1n },
    ]) {
      const result = Transaction.serialize(transaction, { ...scalars, yParity: 0 });
      assert.strictEqual(failure(result).reason, "InvalidField");
    }
  });

  it("hashes any bytes, and refuses what is not hex", () => {
    assert.strictEqual(ok(Transaction.hash("0x")), keccak256("0x"));
    assert.strictEqual(ok(Result.flip(Transaction.hash("0xzz")))._tag, "InvalidHexError");
  });
});
