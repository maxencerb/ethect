/**
 * Signing and sending.
 *
 * ```text
 * one call, no capabilities      eth_sendTransaction({ from, to, data, value, …the fields set })
 *                                → the hash of the transaction
 * several calls, or capabilities wallet_sendCalls({ version: "2.0.0", id, from, chainId,
 *                                                   atomicRequired: true, calls, capabilities })
 *                                → a handle: only the wallet knows its id
 * ```
 *
 * What a wallet refuses a batch with, beyond the rows of `failures.ts`:
 *
 * | The wallet answers                                   | Failure                             |
 * | ---------------------------------------------------- | ----------------------------------- |
 * | `wallet_sendCalls` not found, 4200, 5710, 5740, 5760 | `TxUnsupported` `"atomic"`          |
 * | 5700                                                 | `TxUnsupported` `"capability"`      |
 * | 5750                                                 | `TxUnsupported` `"upgradeRejected"` |
 * | 5720, a duplicate id                                 | none: the handle of that id         |
 *
 * A call without `to`, a deployment, goes in no batch: `TxUnsupported` `"creation"`, before the
 * wallet is asked. One takes it for a call to the zero address, which deploys nothing.
 */
import { Effect, Random } from "effect";
import { set } from "../../internal/fields.ts";
import { unserved } from "../../internal/unserved.ts";
import * as Hex from "../../primitives/Hex.ts";
import * as Wallet from "../../rpc/namespaces/Wallet.ts";
import type * as Method from "../../rpc/Method.ts";
import { creation, TxUnsupported } from "../../tx/errors.ts";
import type * as Tx from "../../tx/Tx.ts";
import type { SignerRejected, SignerError } from "../errors.ts";
import type { Sender } from "../service.ts";
import type { Chain } from "./chain.ts";
import { type Code, refusal } from "./failures.ts";
import type { Link } from "./link.ts";
import * as Request from "./request.ts";

type Submit = Sender["Service"]["submit"];
type Submission = Parameters<Submit>[0];
type Failure = SignerRejected | TxUnsupported | SignerError;

/** The kind of the handles a wallet gives: an EIP-5792 batch id. */
export const KIND = "eip5792";

const explained = {
  atomic: "The wallet does not take these calls as one batch (EIP-5792)",
  capability: "The wallet lacks a capability that was asked for, and not as optional",
  upgradeRejected: "The user refused the upgrade of the account that a batch needs",
} as const;

/** The rows an error code decides. A wallet that has no `wallet_sendCalls` is the one `unserved` tells. */
const rows: Partial<Record<Code, keyof typeof explained>> = {
  UnsupportedChainId: "atomic",
  BundleTooLarge: "atomic",
  AtomicityNotSupported: "atomic",
  UnsupportedNonOptionalCapability: "capability",
  AtomicReadyWalletRejectedUpgrade: "upgradeRejected",
};

const unsupported = (reason: TxUnsupported["reason"], message: string) =>
  new TxUnsupported({ reason, message });

/** What a wallet refused a batch with. */
const refused = (error: Method.Error): Failure => {
  const row = error._tag === "RpcError" ? rows[error.reason._tag] : undefined;
  const reason = unserved(error) ? "atomic" : row;
  return reason === undefined
    ? refusal("send the calls as one")(error)
    : unsupported(reason, `${explained[reason]}: ${error.message}`);
};

/** An id for a batch: 32 random bytes in hex, as the hash a wallet would give. */
const randomId = Effect.map(
  Effect.all(Array.from({ length: 32 }, () => Random.nextIntBetween(0, 255))),
  (bytes) => Hex.fromBytes(Uint8Array.from(bytes)),
);

/** The transaction fields of each call. A list has one set per call. */
const fieldsOf = ({ calls, fields }: Submission): ReadonlyArray<Tx.Fields | undefined> =>
  calls.map((_, index) => (Array.isArray(fields) ? fields[index] : fields));

/** Whether a call deploys a contract itself: it has no address. */
const creates = ({ to }: Submission["calls"][number]): boolean => to === undefined;

/**
 * Whether nothing is asked that only a batch can carry: no capability, and one call. A
 * deployment goes in no batch: a capability asked as optional is left out of it.
 */
const isPlain = ({ calls, capabilities = {} }: Submission) => {
  const asked = Object.values(capabilities);
  const carried = calls.some(creates) ? asked.filter(({ optional }) => optional !== true) : asked;
  return calls.length === 1 && carried.length === 0;
};

export const make = (wallet: Link, chain: Chain): Submit => {
  /** One call as a transaction of its own: its hash. */
  const one = (request: Submission): Effect.Effect<Tx.Transactions, Failure> => {
    const { calls, chainId, from } = request;
    const transaction = Request.transaction(from, calls[0]!, fieldsOf(request)[0]);
    return chain
      .on(
        chainId,
        wallet(Wallet.sendTransaction(transaction)).pipe(
          Effect.mapError(refusal("send the transaction")),
        ),
      )
      .pipe(Effect.map((hash) => ({ _tag: "Transactions", hashes: [hash], from, chainId })));
  };

  /** The calls as one batch: a handle. Nothing is asked of a wallet that could not take them. */
  const batch = Effect.fnUntraced(function* (
    request: Submission,
  ): Effect.fn.Return<Tx.Handle, Failure> {
    const { calls, capabilities, chainId, from } = request;
    if (calls.some(creates)) return yield* creation();
    if (calls.length > 1 && !request.atomic) {
      return yield* unsupported(
        "atomic",
        "A wallet takes several calls only as one: submit each call on its own instead",
      );
    }
    const stray = fieldsOf(request).flatMap((fields) => Object.keys(set(fields)))[0];
    if (stray !== undefined) {
      return yield* unsupported(
        "atomic",
        `A batch (EIP-5792) has no place for transaction fields, and ${stray} is set: the wallet decides them`,
      );
    }
    const id = request.id ?? (yield* randomId);
    const sent = wallet(
      Wallet.sendCalls({
        version: "2.0.0",
        id,
        from,
        chainId,
        atomicRequired: true,
        calls: calls.map(Request.call),
        ...(capabilities === undefined ? {} : { capabilities }),
      }),
    ).pipe(
      Effect.map((answer) => answer.id),
      // the wallet has this batch already: asked again, it is the same one
      Effect.catchReason("RpcError", "DuplicateId", () => Effect.succeed(id)),
      Effect.mapError(refused),
    );
    return { _tag: "Handle", kind: KIND, id: yield* chain.on(chainId, sent), from, chainId };
  });

  return (request) => (isPlain(request) ? one(request) : batch(request));
};
