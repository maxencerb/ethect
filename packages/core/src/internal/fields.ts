import type { Unsigned } from "../crypto/Transaction.ts";
import type * as TransactionRequest from "../rpc/shapes/execution/TransactionRequest.ts";
import type * as Tx from "../tx/Tx.ts";

/** The names of `Tx.Fields`, all of them: one that is missing here does not compile. */
const names: Readonly<Record<keyof Tx.Fields, true>> = {
  nonce: true,
  gas: true,
  maxFeePerGas: true,
  maxPriorityFeePerGas: true,
  gasPrice: true,
  accessList: true,
  type: true,
};

/**
 * The transaction fields a caller set, as a transaction request takes them.
 *
 * - One left `undefined` is not set: it is left out, for whoever fills the request in to decide.
 * - Only the names of `Tx.Fields` are taken. A transaction that was read from its bytes is given
 *   whole, and its `to`, `value`, `data` and `chainId` are not those of the call that is sent.
 */
export const set = (fields: Tx.Fields = {}): Partial<TransactionRequest.TransactionRequest> =>
  Object.fromEntries(
    Object.entries(fields).filter(
      ([name, value]) => value !== undefined && Object.hasOwn(names, name),
    ),
  );

/**
 * The type of the transaction these fields make, when no field here can carry it: one with
 * blobs, or one with authorizations. A transaction that was read may hold either, whether it
 * says its type or not, and leaving them out in silence would send another transaction.
 */
export const beyond = (fields: Tx.Fields = {}): "eip4844" | "eip7702" | undefined => {
  const { type, authorizationList, blobVersionedHashes, maxFeePerBlobGas }: Partial<Unsigned> =
    fields;
  if (type === "eip4844" || (blobVersionedHashes ?? maxFeePerBlobGas) !== undefined) {
    return "eip4844";
  }
  return type === "eip7702" || authorizationList !== undefined ? "eip7702" : undefined;
};
