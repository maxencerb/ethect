/** Transactions read from their bytes, as a program has them that gives one whole as `fields`. */
import { Transaction } from "../../src/index.ts";
import type { Address, Hash, Tx } from "../../src/index.ts";
import { ok } from "../crypto/keys.ts";

const elsewhere = `0x${"ee".repeat(20)}` as Address.Address;

/** The fields of it that say how a transaction is sent: any node takes them from a first nonce. */
export const fields = {
  type: "eip1559",
  nonce: 0,
  gas: 50_000n,
  maxFeePerGas: 3n * 10n ** 9n,
  maxPriorityFeePerGas: 7n,
  accessList: [],
} satisfies Tx.Fields;

/** Read from bytes, a transaction for another chain, to another account, with a value and data. */
const read = (more: Partial<Transaction.Unsigned>) => {
  const call = { chainId: 1, to: elsewhere, value: 999n, data: "0xdeadbeef" } as const;
  const bytes = ok(Transaction.serializeResult({ ...fields, ...call, ...more }));
  return ok(Transaction.parseResult(bytes)).transaction;
};

/** One of type EIP-1559. */
export const parsed = read({});

const authorizations = read({
  type: "eip7702",
  authorizationList: [
    { chainId: 0n, address: elsewhere, nonce: 0n, yParity: 0, r: "0x1", s: "0x1" },
  ],
});
const blobs = read({
  type: "eip4844",
  maxFeePerBlobGas: 1n,
  blobVersionedHashes: [`0x01${"00".repeat(31)}` as Hash.Hash],
});

/**
 * The fields of transactions no signer sends from fields alone, with their type: said, and left
 * to what they hold.
 */
export const beyond: ReadonlyArray<readonly [type: string, fields: Tx.Fields]> = [
  ["eip7702", authorizations],
  ["eip7702", { ...authorizations, type: undefined }],
  // what another type has no place for is not left out of it in silence
  ["eip7702", { ...authorizations, type: "eip1559" }],
  ["eip7702", { type: "eip7702" }],
  ["eip4844", blobs],
  ["eip4844", { ...blobs, type: undefined }],
  ["eip4844", { ...blobs, type: undefined, blobVersionedHashes: undefined } as Tx.Fields],
  ["eip4844", { type: "eip4844" }],
];
