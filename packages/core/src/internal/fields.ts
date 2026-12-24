import type { Unsigned } from "../crypto/Transaction.ts";
import type * as Call from "../call/Call.ts";
import type * as TransactionRequest from "../rpc/shapes/execution/TransactionRequest.ts";
import { TxUnsupported } from "../tx/errors.ts";
import type * as Tx from "../tx/Tx.ts";

/** The names of `Tx.Fields`, all of them: one that is missing here does not compile. */
const names: Readonly<Record<keyof Tx.Fields, true>> = {
  nonce: true,
  gas: true,
  maxFeePerGas: true,
  maxPriorityFeePerGas: true,
  gasPrice: true,
  accessList: true,
  authorizationList: true,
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
 * blobs. A transaction that was read may hold some, whether it says its type or not, and leaving
 * them out in silence would send another transaction.
 */
export const beyond = (fields: Tx.Fields = {}): "eip4844" | undefined => {
  const { type, blobVersionedHashes, maxFeePerBlobGas }: Partial<Unsigned> = fields;
  const holds = (blobVersionedHashes ?? maxFeePerBlobGas) !== undefined;
  return type === "eip4844" || holds ? "eip4844" : undefined;
};

/**
 * Why this call is not sent with these fields: a transaction that carries authorizations
 * (EIP-7702) calls an account, and creates no contract.
 */
export const uncreatable = (
  { to }: Pick<Call.Encoded, "to">,
  { authorizationList }: Tx.Fields = {},
): TxUnsupported | undefined =>
  to !== undefined || authorizationList === undefined
    ? undefined
    : new TxUnsupported({
        reason: "creation",
        message:
          "A transaction that carries authorizations (EIP-7702) deploys no contract: send the deployment without them, or deploy through a factory contract",
      });
