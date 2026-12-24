import type * as Call from "../call/Call.ts";
import type * as TransactionRequest from "../rpc/shapes/execution/TransactionRequest.ts";
import { TxUnsupported } from "../tx/errors.ts";
import type * as Tx from "../tx/Tx.ts";

/**
 * The names of `Tx.Fields`: one that is missing here does not compile. The sidecar is not a field
 * of a transaction, and travels beside it.
 */
const names: Readonly<Record<Exclude<keyof Tx.Fields, "sidecar">, true>> = {
  nonce: true,
  gas: true,
  maxFeePerGas: true,
  maxPriorityFeePerGas: true,
  gasPrice: true,
  accessList: true,
  authorizationList: true,
  blobVersionedHashes: true,
  maxFeePerBlobGas: true,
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
 * Whether these fields are of a transaction that carries blobs. One that was read says it by the
 * names of its blobs, whether it says its type or not: leaving them out in silence would send
 * another transaction.
 */
export const blobbed = ({
  type,
  sidecar,
  blobVersionedHashes,
  maxFeePerBlobGas,
}: Tx.Fields = {}): boolean =>
  type === "eip4844" || (sidecar ?? blobVersionedHashes ?? maxFeePerBlobGas) !== undefined;

/**
 * Why this call is not sent with these fields: a transaction that carries authorizations
 * (EIP-7702) or blobs (EIP-4844) calls an account, and creates no contract.
 */
export const uncreatable = (
  { to }: Pick<Call.Encoded, "to">,
  { authorizationList, blobVersionedHashes }: Tx.Fields = {},
): TxUnsupported | undefined =>
  to !== undefined || (authorizationList ?? blobVersionedHashes) === undefined
    ? undefined
    : new TxUnsupported({
        reason: "creation",
        message:
          "A transaction that carries authorizations (EIP-7702) or blobs (EIP-4844) deploys no contract: send the deployment without them, or through a factory contract",
      });
