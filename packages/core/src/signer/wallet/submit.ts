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
 * Once it was asked, a wallet that does not clearly refuse may have sent it:
 *
 * | The wallet answers                                   | Failure                             |
 * | ---------------------------------------------------- | ----------------------------------- |
 * | a refusal: the user's, one `refused` lists, or one   | as `failures.ts` says it            |
 * | whose words `refusals.ts` knows                      |                                     |
 * | the revert of a call, which it ran first             | `Reverted`                          |
 * | the network has this transaction                     | `TxLost` `"unanswered"`             |
 * | anything else, or what cannot be read                | `TxLost` `"unanswered"`             |
 *
 * The one of a batch has the handle of the id that was chosen here: the wallet may know it.
 *
 * What a wallet refuses a batch with, beyond them:
 *
 * | The wallet answers                                   | Failure                             |
 * | ---------------------------------------------------- | ----------------------------------- |
 * | `wallet_sendCalls` not found, 4200, 5710, 5740, 5760 | `TxUnsupported` `"atomic"`          |
 * | 5700                                                 | `TxUnsupported` `"capability"`      |
 * | 5750                                                 | `TxUnsupported` `"upgradeRejected"` |
 * | 5720, a duplicate id                                 | none: the handle of that id         |
 */
import { Effect, Random } from "effect";
import { set } from "../../internal/fields.ts";
import { unserved } from "../../internal/unserved.ts";
import * as Hex from "../../primitives/Hex.ts";
import * as Wallet from "../../rpc/namespaces/Wallet.ts";
import type * as Method from "../../rpc/Method.ts";
import { changed, TxLost, TxUnsupported } from "../../tx/errors.ts";
import type * as Tx from "../../tx/Tx.ts";
import type { SignerRejected, SignerError } from "../errors.ts";
import { Reverted } from "../Estimate.ts";
import * as Refusals from "../refusals.ts";
import type { Sender } from "../service.ts";
import type { Chain } from "./chain.ts";
import { type Code, failure, refusedToSend } from "./failures.ts";
import type { Link } from "./link.ts";
import * as Request from "./request.ts";

type Submit = Sender["Service"]["submit"];
type Submission = Parameters<Submit>[0];
type Failure = SignerRejected | TxUnsupported | TxLost | Reverted | SignerError;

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

const ONE = "send the transaction";
const AS_ONE = "send the calls as one";

/**
 * The codes that say the request was not taken, whatever the words: it is not one the wallet
 * reads, has a method for, or lets this page make, or it has not got the chain.
 */
const refused = new Set<Code>([
  "InvalidRequest",
  "InvalidParams",
  "MethodNotFound",
  "MethodNotSupported",
  "UnsupportedMethod",
  "Unauthorized",
  "ChainDisconnected",
  "UnrecognizedChain",
]);

/**
 * Whether nothing can have been sent: the wallet refused, or never got the request. -32700 is not
 * one of them: it may be said of what the node answered, once the transaction was signed.
 */
const isUnsent = (error: Method.Error): boolean => {
  switch (error._tag) {
    case "RpcError":
      return refused.has(error.reason._tag) || Refusals.isUnnamed(error);
    case "CodecError":
      return error.on === "params";
    case "TransportError":
      return error.reason._tag === "Unserializable";
  }
};

const maybeSent = (cause: SignerError) => new TxLost({ reason: "unanswered", receipts: [], cause });

/** What a wallet that was asked to send answered, when it is not a hash or an id. */
const afterAsking =
  (what: string) =>
  (error: Method.Error): Failure => {
    const known = refusedToSend(what, error);
    if (known !== undefined) {
      const isThere = known._tag === "SignerError" && known.reason === "AlreadyKnown";
      return isThere ? maybeSent(known) : known;
    }
    const revert = error._tag === "RpcError" ? Refusals.revertOf(error) : undefined;
    if (revert !== undefined) {
      const words = revert.data === undefined && error._tag === "RpcError" && { cause: error };
      return new Reverted({ ...revert, ...words });
    }
    const said = failure(what)(error);
    return isUnsent(error) ? said : maybeSent(said);
  };

/** The same for a batch, which has rows of its own, and a handle to ask the wallet about. */
const afterAskingBatch =
  (handle: Tx.Handle) =>
  (error: Method.Error): Failure => {
    const known = refusedToSend(AS_ONE, error);
    const row = error._tag === "RpcError" ? rows[error.reason._tag] : undefined;
    const reason = known !== undefined ? undefined : unserved(error) ? "atomic" : row;
    if (reason !== undefined) {
      return unsupported(reason, `${explained[reason]}: ${error.message}`);
    }
    const failure = afterAsking(AS_ONE)(error);
    return failure._tag === "TxLost" ? changed(failure, { pending: handle }) : failure;
  };

/** An id for a batch: 32 random bytes in hex, as the hash a wallet would give. */
const randomId = Effect.map(
  Effect.all(Array.from({ length: 32 }, () => Random.nextIntBetween(0, 255))),
  (bytes) => Hex.fromBytes(Uint8Array.from(bytes)),
);

/** The transaction fields of each call. A list has one set per call. */
const fieldsOf = ({ calls, fields }: Submission): ReadonlyArray<Tx.Fields | undefined> =>
  calls.map((_, index) => (Array.isArray(fields) ? fields[index] : fields));

/** Whether nothing is asked that only a batch can carry: no capability, and one call. */
const isPlain = ({ calls, capabilities = {} }: Submission) =>
  calls.length === 1 && Object.keys(capabilities).length === 0;

export const make = (wallet: Link, chain: Chain): Submit => {
  /** One call as a transaction of its own: its hash. */
  const one = (request: Submission): Effect.Effect<Tx.Transactions, Failure> => {
    const { calls, chainId, from } = request;
    const transaction = Request.transaction(from, calls[0]!, fieldsOf(request)[0]);
    return chain
      .on(
        chainId,
        wallet(Wallet.sendTransaction(transaction)).pipe(Effect.mapError(afterAsking(ONE))),
      )
      .pipe(Effect.map((hash) => ({ _tag: "Transactions", hashes: [hash], from, chainId })));
  };

  /** The calls as one batch: a handle. Nothing is asked of a wallet that could not take them. */
  const batch = Effect.fnUntraced(function* (
    request: Submission,
  ): Effect.fn.Return<Tx.Handle, Failure> {
    const { calls, capabilities, chainId, from } = request;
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
    const handle: Tx.Handle = { _tag: "Handle", kind: KIND, id, from, chainId };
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
      Effect.mapError(afterAskingBatch(handle)),
    );
    return { ...handle, id: yield* chain.on(chainId, sent) };
  });

  return (request) => (isPlain(request) ? one(request) : batch(request));
};
