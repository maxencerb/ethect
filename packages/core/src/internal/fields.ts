import type * as Call from "../call/Call.ts";
import type * as TransactionRequest from "../rpc/shapes/execution/TransactionRequest.ts";
import { nowhereAmong, TxUnsupported } from "../tx/errors.ts";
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
 * The names of what is set, the sidecar among them: for a signer that has no place for some of
 * them, and says which.
 */
export const setIn = (fields: Tx.Fields = {}): ReadonlyArray<string> => [
  ...Object.keys(set(fields)),
  ...(fields.sidecar === undefined ? [] : ["sidecar"]),
];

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

/** The fields of each call: those at its place in a list, or the one set they all have. */
export const ofEach = (
  calls: ReadonlyArray<unknown>,
  fields: Tx.Fields | ReadonlyArray<Tx.Fields> | undefined,
): ReadonlyArray<Tx.Fields> =>
  calls.map((_, index) => (Array.isArray(fields) ? fields[index] : fields) ?? {});

/** Why several calls that run as one take no list of fields: they are one transaction. */
export const listed = (
  fields: Tx.Fields | ReadonlyArray<Tx.Fields> | undefined,
): TxUnsupported | undefined =>
  Array.isArray(fields)
    ? new TxUnsupported({
        reason: { _tag: "Atomic" },
        message:
          "Several calls run as one are one transaction, and each call has transaction fields of its own: give one set for all of them",
      })
    : undefined;

/** What goes with one transaction, and is no setting for each of several. */
const OF_ONE = ["nonce", "sidecar", "blobVersionedHashes", "authorizationList"] as const;

const unplaced = (message: string) => new TxUnsupported({ reason: { _tag: "Signing" }, message });

/**
 * Why these fields are not those of `calls` calls: a list has one set for each. Without a call
 * there is no transaction, and nothing would carry the blobs that were given.
 */
export const miscounted = (
  fields: Tx.Fields | ReadonlyArray<Tx.Fields> | undefined,
  calls: number,
): TxUnsupported | undefined => {
  if (Array.isArray(fields)) {
    return fields.length === calls
      ? undefined
      : unplaced(
          `fields is a list of ${fields.length}, and the calls are ${calls}: give one set for each call, {} for a call with none`,
        );
  }
  return calls === 0 && (fields as Tx.Fields | undefined)?.sidecar !== undefined
    ? unplaced("There are blobs and no call: a transaction carries them, such as { to: inbox }")
    : undefined;
};

/**
 * Why one set of fields does not go with each of several transactions: a nonce is used once, and
 * blobs or authorizations would go out, and be paid, with every one of them. `why` says what made
 * several of the calls, when they were to be one.
 */
export const shared = (
  fields: Tx.Fields | ReadonlyArray<Tx.Fields> | undefined,
  transactions: number,
  why?: string,
): TxUnsupported | undefined => {
  const name =
    transactions < 2
      ? undefined
      : OF_ONE.find((name) => (fields as Tx.Fields)?.[name] !== undefined);
  return name === undefined
    ? undefined
    : unplaced(
        `${name} is of one transaction, and these calls take ${transactions}: give fields as a list, with it at the place of its call${why === undefined ? "" : `. They do not go as one: ${why}`}`,
      );
};

/**
 * Why this call is not sent with these fields: a transaction that carries authorizations
 * (EIP-7702) or blobs (EIP-4844) calls an account, and creates no contract. One that carries nothing
 * calls an account too: for a signer that is given a call by nobody but a program.
 */
export const uncreatable = (
  { to, data }: Pick<Call.Encoded, "to" | "data">,
  { authorizationList, blobVersionedHashes }: Tx.Fields = {},
): TxUnsupported | undefined =>
  nowhereAmong([{ to, data }]) ??
  (to !== undefined || (authorizationList ?? blobVersionedHashes) === undefined
    ? undefined
    : new TxUnsupported({
        reason: { _tag: "Creation" },
        message:
          "A transaction that carries authorizations (EIP-7702) or blobs (EIP-4844) deploys no contract: send the deployment without them, or through a factory contract",
      }));
