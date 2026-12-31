/**
 * Signing and sending.
 *
 * ```text
 * one call, no capabilities      eth_sendTransaction({ from, chainId, to, data, value, …the fields set })
 *                                → the hash of the transaction
 * several calls, or capabilities wallet_sendCalls({ version: "2.0.0", id, from, chainId,
 *                                                   atomicRequired: true, calls, capabilities })
 *                                → a handle: only the wallet knows its id. It holds the
 *                                  transactions too, when the wallet names them      named.ts
 *
 * one call of a contract account eth_getCode(from), asked of the node: `account.ts`
 *                                wallet_getCapabilities, unless it is known
 *   atomic "supported"           wallet_sendCalls, as several calls
 *   anything else                eth_sendTransaction
 * authorizations (EIP-7702)      nothing is asked: TxUnsupported Signing. Several wallets drop
 *                                them, send the transaction all the same, and say nothing
 * ```
 *
 * A contract account has no transaction of its own, so the hash its wallet answers may be no
 * transaction's: a Safe gives the hash its owners sign. Its handle says when there is one. The
 * wallet of a key is asked nothing more, whether or not its account is upgraded (EIP-7702).
 *
 * Once it was asked, a wallet that does not clearly refuse may have sent it:
 *
 * | The wallet answers                                 | Failure                  |
 * | -------------------------------------------------- | ------------------------ |
 * | a refusal: the user's, one `refused` lists, or one | as `failures.ts` says it |
 * | whose words `refusals.ts` knows                    |                          |
 * | the revert of a call, which it ran first           | `Reverted`               |
 * | the network has this transaction                   | `TxLost` `Unanswered`    |
 * | anything else, or what cannot be read              | `TxLost` `Unanswered`    |
 *
 * The one of a batch has the handle of the id that was chosen here: the wallet may know it.
 *
 * What a wallet refuses a batch with, beyond them:
 *
 * | The wallet answers                                   | Failure                           |
 * | ---------------------------------------------------- | --------------------------------- |
 * | `wallet_sendCalls` not found, 4200, 5710, 5740, 5760 | `TxUnsupported` `Atomic`          |
 * | 5700                                                 | `TxUnsupported` `Capability`      |
 * | 5750                                                 | `TxUnsupported` `UpgradeRejected` |
 * | 5720, a duplicate id                                 | none: the handle of that id       |
 *
 * And 4200, a wallet saying it cannot, where what was asked tells what it may be:
 *
 * | 4200 to                                           | Failure                    |
 * | ------------------------------------------------- | -------------------------- |
 * | a call without `to`                               | `TxUnsupported` `Creation` |
 * | `eth_sendTransaction` with transaction fields set | `TxUnsupported` `Signing`  |
 *
 * A call without `to`, a deployment, goes in no batch: `TxUnsupported` `Creation`, before the
 * wallet is asked. One takes it for a call to the zero address, which deploys nothing.
 *
 * Transaction fields have no place in a batch, which is said before the wallet is asked. It is
 * `Atomic` when each call may go alone with them. It is `Signing` when a call is a batch alone
 * too: one of a contract account, or one that asks for a capability.
 */
import { Effect, Predicate } from "effect";
import { randomBytes } from "../../crypto/random.ts";
import { ofEach, setIn } from "../../internal/fields.ts";
import { answered, leaves, own } from "../../internal/limit.ts";
import { unended } from "../../internal/quoted.ts";
import { unserved } from "../../internal/unserved.ts";
import * as Hex from "../../primitives/Hex.ts";
import * as Wallet from "../../rpc/namespaces/Wallet.ts";
import type * as Method from "../../rpc/Method.ts";
import { changed, creation, TxLost, TxUnsupported } from "../../tx/errors.ts";
import type * as Tx from "../../tx/Tx.ts";
import type { Transport } from "../../transport/service.ts";
import type { SignerRejected, SignerError } from "../errors.ts";
import { Reverted } from "../Estimate.ts";
import * as Refusals from "../refusals.ts";
import type { Sender } from "../service.ts";
import type { IsContract } from "./account.ts";
import { type Code, failure, refusedToSend } from "./failures.ts";
import type { Link, Prompt } from "./link.ts";
import { named } from "./named.ts";
import * as Request from "./request.ts";

type Submit = Sender["Service"]["submit"];
type CapabilitiesOf = Sender["Service"]["capabilities"];
type Submission = Parameters<Submit>[0];
type Failure = SignerRejected | TxUnsupported | TxLost | Reverted | SignerError;

/** The kind of the handles a wallet gives: an EIP-5792 batch id. */
export const KIND = "eip5792";

const explained = {
  Atomic: "The wallet does not take these calls as one batch (EIP-5792)",
  Capability: "The wallet lacks a capability that was asked for, and not as optional",
  UpgradeRejected: "The user refused the upgrade of the account that a batch needs",
} as const;

/**
 * The rows an error code decides. A wallet that has no `wallet_sendCalls` is the one `unserved`
 * tells.
 */
const rows: Partial<Record<Code, keyof typeof explained>> = {
  UnsupportedChainId: "Atomic",
  BundleTooLarge: "Atomic",
  AtomicityNotSupported: "Atomic",
  UnsupportedNonOptionalCapability: "Capability",
  AtomicReadyWalletRejectedUpgrade: "UpgradeRejected",
};

const unsupported = (reason: TxUnsupported["reason"], message: string) =>
  new TxUnsupported({ reason, message });

/** The wallet said it cannot, and not why: its own words, then what it may be. */
const perhaps = (error: Method.Error, why: string) => `${unended(error.message)}. ${why}`;

const noCreation = (error: Method.Error) =>
  unsupported(
    { _tag: "Creation" },
    perhaps(
      error,
      "The wallet may create no contract: Deploy.deterministic goes through a factory",
    ),
  );

/** Whether a call deploys a contract itself: it has no address. */
const creates = ({ to }: Submission["calls"][number]): boolean => to === undefined;

/** Whether a wallet says it cannot do what was asked, which is to create a contract. */
const createsNone = (error: Method.Error, { calls }: Submission) =>
  error._tag === "RpcError" && error.reason._tag === "UnsupportedMethod" && calls.some(creates);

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
      return (
        refused.has(error.reason._tag) || Refusals.isUnnamed(error) || Refusals.saysNotSent(error)
      );
    case "CodecError":
      return error.on === "params";
    case "TransportError":
      return error.reason._tag === "Unserializable";
  }
};

/** What a wallet could not do, when nothing it answered says that it sent nothing. */
const SAY = "say whether it sent this";

const maybeSent = (cause: SignerError) =>
  new TxLost({ reason: { _tag: "Unanswered" }, receipts: [], cause });

/** What a wallet that was asked to send answered, when it is not a hash or an id. */
const afterAsking =
  (what: string) =>
  (error: Method.Error): Failure => {
    const known = refusedToSend(what, error);
    if (known !== undefined) {
      const isThere = known._tag === "SignerError" && known.reason._tag === "AlreadyKnown";
      return isThere ? maybeSent(known) : known;
    }
    const revert = error._tag === "RpcError" ? Refusals.revertOf(error) : undefined;
    if (revert !== undefined) {
      const words = revert.data === undefined && error._tag === "RpcError" && { cause: error };
      return new Reverted({ ...revert, ...words });
    }
    return isUnsent(error) ? failure(what)(error) : maybeSent(failure(SAY)(error));
  };

/** The same for a batch, which has rows of its own, and a handle to ask the wallet about. */
const afterAskingBatch =
  (handle: Tx.Handle) =>
  (error: Method.Error): Failure => {
    const known = refusedToSend(AS_ONE, error);
    const row = error._tag === "RpcError" ? rows[error.reason._tag] : undefined;
    const tag = known !== undefined ? undefined : unserved(error) ? "Atomic" : row;
    if (tag !== undefined) {
      return unsupported({ _tag: tag }, `${explained[tag]}: ${error.message}`);
    }
    const failure = afterAsking(AS_ONE)(error);
    return failure._tag === "TxLost" ? changed(failure, { pending: handle }) : failure;
  };

/**
 * An id for a batch: 32 random bytes in hex, as the hash a wallet would give. Whoever guesses one
 * can use it first, and the wallet refuses the batch: the bytes are those a key can be made of.
 */
const randomId = Effect.map(randomBytes(32), Hex.fromBytes);

const fieldsOf = ({ calls, fields }: Submission) => ofEach(calls, fields);

/** What a wallet refused a transaction with. */
const refusedAlone =
  (request: Submission) =>
  (error: Method.Error): Failure => {
    if (refusedToSend(ONE, error) !== undefined) return afterAsking(ONE)(error);
    if (createsNone(error, request)) return noCreation(error);
    const fields = setIn(fieldsOf(request)[0]).join(", ");
    return fields !== "" && error._tag === "RpcError" && error.reason._tag === "UnsupportedMethod"
      ? unsupported(
          { _tag: "Signing" },
          perhaps(
            error,
            `The wallet may decide the fields of a transaction itself, and ${fields} is set`,
          ),
        )
      : afterAsking(ONE)(error);
  };

/**
 * Whether nothing is asked that only a batch can carry: no capability, and one call. A
 * deployment goes in no batch: a capability asked as optional is left out of it.
 */
const isPlain = ({ calls, capabilities = {} }: Submission) => {
  const asked = Object.values(capabilities);
  const carried = calls.some(creates) ? asked.filter(({ optional }) => optional !== true) : asked;
  return calls.length === 1 && carried.length === 0;
};

export const make = (
  wallet: Link,
  prompt: Prompt,
  isContract: IsContract,
  capabilitiesOf: CapabilitiesOf,
): Submit => {
  /** Whether the wallet runs calls as one. One that cannot say is taken not to. */
  const atomicOf = ({ chainId, from }: Submission) =>
    capabilitiesOf(from, chainId).pipe(
      Effect.map(({ atomic }) => atomic),
      // what is wrong with the wallet is said by what it is asked for next
      Effect.orElseSucceed(() => "unsupported" as const),
    );

  /** One call as a transaction of its own: its hash. */
  const one = (request: Submission): Effect.Effect<Tx.Transactions, Failure> => {
    const { calls, chainId, from } = request;
    const transaction = Request.transaction(from, chainId, calls[0]!, fieldsOf(request)[0]);
    const sent = wallet(Wallet.sendTransaction(transaction)).pipe(
      Effect.mapError(refusedAlone(request)),
      Effect.map((hash): Tx.Transactions => ({
        _tag: "Transactions",
        hashes: [hash],
        from,
        chainId,
      })),
    );
    return prompt(from, chainId, "Send", Effect.andThen(leaves("unnamed"), answered(sent)));
  };

  /** The calls as one batch: a handle. Nothing is asked of a wallet that could not take them. */
  const batch = Effect.fnUntraced(function* (
    request: Submission,
  ): Effect.fn.Return<Tx.Handle, Failure, Transport> {
    const { calls, capabilities = {}, chainId, from } = request;
    if (calls.some(creates)) return yield* creation();
    if (calls.length > 1 && !request.atomic) {
      return yield* unsupported(
        { _tag: "Atomic" },
        "A wallet takes several calls only as one: submit each call on its own instead",
      );
    }
    const stray = fieldsOf(request).flatMap(setIn)[0];
    if (stray !== undefined) {
      const asks = Object.keys(capabilities).length > 0;
      if (!asks && (yield* isSmart(request))) {
        return yield* unsupported(
          { _tag: "Signing" },
          `The account is a contract, whose wallet decides the fields of the transaction that runs a call: ${stray} is set, and has no place`,
        );
      }
      return yield* unsupported(
        { _tag: asks ? "Signing" : "Atomic" },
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
        ...(request.capabilities === undefined ? {} : { capabilities }),
      }),
    ).pipe(
      // the wallet has this batch already: asked again, it is the same one
      Effect.catchReason("RpcError", "DuplicateId", () => Effect.succeed({ id })),
      Effect.mapError(afterAskingBatch(handle)),
      Effect.map((answer): Tx.Handle => {
        const hashes = named(answer, chainId);
        return { ...handle, id: answer.id, ...(hashes !== undefined && { hashes }) };
      }),
    );
    return yield* prompt(from, chainId, "Send", Effect.andThen(leaves(handle), answered(sent)));
  });

  /** Whether the account is a contract, whose wallet takes each of its calls as a batch. */
  const isSmart = Effect.fnUntraced(function* (request: Submission) {
    return (
      (yield* isContract(request.from, request.chainId)) &&
      (yield* atomicOf(request)) === "supported"
    );
  });

  /**
   * One call: a transaction, or a batch of one for a contract account whose wallet runs calls as
   * one. That wallet then says what became of it.
   */
  const single = Effect.fnUntraced(function* (
    request: Submission,
  ): Effect.fn.Return<Tx.Pending, Failure, Transport> {
    return (yield* isSmart(request)) ? yield* batch(request) : yield* one(request);
  });

  return own((request) => {
    const { delegate } = request;
    if (delegate !== undefined) return Effect.fail(Request.unauthorized(delegate.address));
    const refused = fieldsOf(request).map(Request.refused).find(Predicate.isNotUndefined);
    if (refused !== undefined) return Effect.fail(refused);
    return isPlain(request) ? single(request) : batch(request);
  });
};
