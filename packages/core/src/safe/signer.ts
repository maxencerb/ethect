/**
 * A Safe as the signer of a program. Its owner is the signer the layer is given.
 *
 * ```text
 * Tx.submit(calls)     one transaction of the Safe, whatever the number of calls
 *   its nonce            the one after the last that waits in the queue, or the one of `Tx.fields`
 *   one signature is enough, and it is the next one the Safe runs
 *     the nonce was given     the owner signs, then sends execTransaction: that very nonce or none
 *     it was not              the owner sends it. Sending it is its approval: nothing else is signed
 *     no account of the sender is an owner    it signs, and the first account of the sender pays
 *   otherwise            the owner signs, and the queue keeps it for the others
 *   the answer           a handle of kind "safe" either way                        handle.ts
 *
 * Tx.wait(handle)      the node says what became of it, whoever executed it        outcome.ts
 *   sent by the owner    also when its wallet sent it again with more fees: the Safe hash is the same
 *   nobody has it        the queue, asked now and then, or the node after two minutes: the wait ends
 *                        with UnknownBatch. It is no proof that nothing will run
 *
 * Signer.signMessage   the owner signs the message as the Safe, when one signature is enough
 * ```
 *
 * What is submitted is prepared, signed and proposed one at a time: two transactions at once would
 * take the same nonce, and one of them would never run.
 */
import { Context, Effect, type Layer, Option, Predicate, Result } from "effect";
import * as Call from "../call/Call.ts";
import * as Message from "../crypto/Message.ts";
import * as TypedData from "../crypto/TypedData.ts";
import { turns } from "../internal/alive.ts";
import * as Now from "../internal/now.ts";
import { required } from "../internal/capability.ts";
import { chainId as transportChainId } from "../internal/chainId.ts";
import { ask } from "../internal/ask.ts";
import { setIn } from "../internal/fields.ts";
import { leaves, own, relaying } from "../internal/limit.ts";
import { staying } from "../internal/onChain.ts";
import { Runs } from "../internal/runs.ts";
import type { SafeError, SafeQueueError } from "../internal/safeError.ts";
import type * as Address from "../primitives/Address.ts";
import type * as Hash from "../primitives/Hash.ts";
import type * as Hex from "../primitives/Hex.ts";
import { getTransactionByHash } from "../rpc/namespaces/eth/transactions.ts";
import { SignerError, type SignerRejected } from "../signer/errors.ts";
import { irreplaceable } from "../signer/irreplaceable.ts";
import { sender as senderOf } from "../signer/local/sender.ts";
import { type Both, both, Sender, Signer, type TypedData as Typed } from "../signer/service.ts";
import { signsOn } from "../signer/signsOn.ts";
import { unanswered } from "../signer/unanswered.ts";
import { never } from "../signer/undelegated.ts";
import * as Transport from "../transport/service.ts";
import type { TransportUnknownChain } from "../transport/unknownChain.ts";
import { changed, type TxLost, TxUnsupported } from "../tx/errors.ts";
import type * as Tx from "../tx/Tx.ts";
import { onItsChain, type Reads, standing } from "./account.ts";
import { send } from "./execute.ts";
import { handleOf, read, type Sent } from "./handle.ts";
import { messageTypedData } from "./hash.ts";
import { bytesOf as messageBytesOf } from "./message.ts";
import { outcome } from "./outcome.ts";
import { after, leave } from "./propose.ts";
import type * as Safe from "./Safe.ts";
import { SafeQueue } from "./queue/service.ts";
import { ownerAmong, signedAs, signedBy } from "./sign.ts";
import { pack } from "./signatures.ts";
import { make } from "./transaction.ts";

type Failure = SafeError | SafeQueueError | TransportUnknownChain;

/** What a Safe or its queue refused, as the signer of a program says it. */
const asSigner = (error: Failure): SignerError =>
  new SignerError({
    reason: {
      _tag:
        error._tag === "TransportUnknownChain"
          ? "ChainMismatch"
          : error.reason._tag === "NotAnOwner"
            ? "Unauthorized"
            : "Unknown",
    },
    message: error.message,
    // why the queue failed, and when it takes requests again
    ...(error._tag === "SafeQueueError" && { cause: error }),
  });

const ofSafe = <A, E, R>(effect: Effect.Effect<A, E | Failure, R>) =>
  Effect.catchTags(effect as Effect.Effect<A, Failure, R>, {
    SafeError: (error) => Effect.fail(asSigner(error)),
    SafeQueueError: (error) => Effect.fail(asSigner(error)),
    TransportUnknownChain: (error) => Effect.fail(asSigner(error)),
  }) as Effect.Effect<A, Exclude<E, Failure> | SignerError, R>;

/** The same, where a node that does not answer is a failure of the signer too. */
const ofSigner = <A, E, R>(effect: Effect.Effect<A, E | Failure | Transport.Error, R>) =>
  Effect.catchTags(ofSafe(effect) as Effect.Effect<A, SignerError | Transport.Error, R>, {
    RpcError: (error) => Effect.fail(unanswered(error)),
    TransportError: (error) => Effect.fail(unanswered(error)),
  }) as Effect.Effect<A, Exclude<E, Failure | Transport.Error> | SignerError, R>;

/**
 * The nonce among the fields a program set. Any other field is refused with `Signing`: a Safe
 * takes it for one call no more than for several. Calls of different nonces are refused with
 * `Atomic`: they are one transaction here, and each may be one of its own.
 */
const nonceIn = (
  fields: Tx.Fields | ReadonlyArray<Tx.Fields> | undefined,
): Effect.Effect<number | undefined, TxUnsupported> => {
  const each = (Array.isArray(fields) ? fields : [fields ?? {}]) as ReadonlyArray<Tx.Fields>;
  const other = each.flatMap(setIn).find((key) => key !== "nonce");
  if (other !== undefined) {
    return Effect.fail(
      new TxUnsupported({
        reason: { _tag: "Signing" },
        message: `A transaction of a Safe has no place for the field ${other}: its calls are run later, by whoever executes it. The nonce is the one field it takes`,
      }),
    );
  }
  const [nonce, ...others] = new Set(each.map((one) => one.nonce));
  return others.length === 0
    ? Effect.succeed(nonce)
    : Effect.fail(
        new TxUnsupported({
          reason: { _tag: "Atomic" },
          message:
            "The calls are one transaction of a Safe, which has one nonce: give the same to each call, or submit each on its own",
        }),
      );
};

/** When what a handle needs is asked about, in milliseconds, and how often it has to be missing. */
interface Patience {
  /** After it is first waited for. */
  readonly first: number;
  /** Answers in a row that do not have it, 15 seconds apart. */
  readonly times: number;
}

/** A queue may show what it was given a moment later, and lets go of what was executed. */
const QUEUE: Patience = { first: 0, times: 2 };
/** A node may hear of a transaction later than the one it was sent to. */
const NODE: Patience = { first: 120_000, times: 3 };
/** How long before it is asked again: it has it, or it does not. */
const LATER = 60_000;
const SOON = 15_000;

/** The two services of a Safe. With no sender, its owner signs and executes nothing. */
const build = Effect.fnUntraced(function* (
  safe: Address.Address,
  { owner }: Safe.SignerOptions,
  sender: Sender["Service"] | undefined,
): Effect.fn.Return<Both, never, Signer | SafeQueue | Call.Reader | Transport.Transport> {
  const signer = yield* Signer;
  const queue = yield* SafeQueue;
  const reader = yield* Call.Reader;
  const transport = yield* Transport.Transport;
  const inTurn = turns(1);
  /** What reads a Safe and its queue, on the transport of whoever asks. */
  const around = Context.add(Context.make(Call.Reader, reader), SafeQueue, queue);

  /** By the id of a handle that is open: when what it needs is asked about next. */
  const asked = new Map<string, { readonly at: number; readonly missing: number }>();
  const sureOf = (id: string) =>
    Effect.map(Now.now, (now) => {
      asked.set(id, { at: now + LATER, missing: 0 });
    });

  /**
   * Whether what a handle needs is gone. `isThere` is asked now and then, and not at each block.
   */
  const isGone = Effect.fnUntraced(function* <E, R>(
    id: string,
    { first, times }: Patience,
    isThere: Effect.Effect<boolean, E, R>,
  ) {
    const now = yield* Now.now;
    const before = asked.get(id) ?? { at: now + first, missing: 0 };
    asked.set(id, before);
    if (now < before.at) return false;
    const missing = (yield* isThere) ? 0 : before.missing + 1;
    asked.set(id, { at: now + (missing === 0 ? LATER : SOON), missing });
    return missing >= times;
  });

  const isItself = (account: Address.Address): Effect.Effect<void, SignerError> =>
    account === safe
      ? Effect.void
      : Effect.fail(
          new SignerError({
            reason: { _tag: "Unauthorized" },
            message: `This signer is the Safe ${safe}, and holds no account ${account}`,
          }),
        );

  // --- what is sent ----------------------------------------------------------------

  /**
   * The handle of what `pays` was given to execute. One that does not say whether it sent it
   * leaves the handle in the failure: the node says later whether the Safe ran this transaction.
   */
  const sent = <E, R>(
    transaction: Safe.Transaction,
    pays: Address.Address,
    sending: Effect.Effect<Tx.Pending, E | TxLost, R>,
    signedBy?: Address.Address,
  ) =>
    sending.pipe(
      relaying((left) => handleOf(transaction, left === "unnamed" ? pays : left, signedBy)),
      Effect.map((execution) => handleOf(transaction, execution, signedBy)),
      Effect.mapError((error) =>
        Predicate.isTagged(error, "TxLost")
          ? changed(error, { pending: handleOf(transaction, error.pending ?? pays, signedBy) })
          : error,
      ),
    );

  const undelegated = (delegate: Address.Address) =>
    new TxUnsupported({
      reason: { _tag: "Signing" },
      message: `The Safe ${safe} is a contract, and cannot take the code of ${delegate}: Tx.delegate is for the account of a key`,
    });

  const unsigned = () =>
    new TxUnsupported({
      reason: { _tag: "Signing" },
      message:
        "A Safe signs no transaction of a node: Safe.sign gives the signature of an owner, for Safe.execute",
    });

  const submit = Effect.fnUntraced(function* ({
    calls,
    capabilities,
    chainId,
    delegate,
    fields,
    from,
  }: Parameters<Sender["Service"]["submit"]>[0]) {
    if (delegate !== undefined) return yield* undelegated(delegate.address);
    yield* isItself(from);
    const asked = required(capabilities);
    if (asked !== undefined) {
      return yield* new TxUnsupported({
        reason: { _tag: "Capability" },
        message: `The Safe ${safe} does not have the capability ${asked}`,
      });
    }
    const given = yield* nonceIn(fields);
    const actual = yield* transportChainId;
    if (actual !== chainId) {
      return yield* new SignerError({
        reason: { _tag: "ChainMismatch" },
        message: `The calls are for chain ${chainId}, and the transport in context is on chain ${actual}`,
      });
    }
    const now = yield* standing(safe);
    const nonce = given ?? (yield* unlessGiven(after(safe, now)));
    const transaction = yield* Effect.mapError(
      make(safe, calls, { standing: now, nonce }),
      (error) =>
        // each call on its own needs no contract to run them all
        error._tag === "SafeError" && error.reason._tag === "NoMultiSend"
          ? new TxUnsupported({ reason: { _tag: "Atomic" }, message: error.message })
          : error,
    );
    if (sender === undefined || now.threshold > 1 || nonce !== now.nonce) {
      const signed = yield* signedAs(signer, transaction, now, owner);
      // the queue may have it before it answers
      yield* leaves(handleOf(signed));
      const { handle, isSure } = yield* leave(signed);
      if (isSure) yield* sureOf(handle.id);
      return handle;
    }
    const payer = (yield* sender.accounts).find(
      (account) => now.owners.includes(account) && (owner === undefined || account === owner),
    );
    const pays = payer ?? (yield* senderOf(sender, undefined));
    if (given === undefined && payer !== undefined) {
      const approval = yield* Effect.fromResult(pack([{ owner: payer, approved: true }]));
      return yield* sent(transaction, pays, send(sender, transaction, approval, pays));
    }
    const { confirmations } = yield* signedAs(signer, transaction, now, owner);
    const signatures = yield* Effect.fromResult(pack(confirmations));
    return yield* sent(
      transaction,
      pays,
      send(sender, transaction, signatures, pays),
      confirmations[0]?.owner,
    );
  });

  /** Where a handle stands that the Safe did not run, as far as the node says. */
  const waiting = Effect.fnUntraced(function* (
    { id }: Tx.Handle,
    of: Sent,
    isUsed: boolean,
  ): Effect.fn.Return<Tx.Handle.Status, SignerError | Transport.Error, Transport.Transport> {
    const { asked, execution, safeTxHash } = of;
    const pending = { _tag: "Pending" } as const;
    if (asked !== undefined) {
      // its prompt may be open, and what it sent may be anywhere
      if (!(yield* isGone(id, NODE, Effect.succeed(false)))) return pending;
      const again =
        of.signedBy === undefined || isUsed
          ? `It may have run at another nonce, or still may: look at what the Safe did, and at the wallet of ${asked}, before you pay again`
          : `Its owner signed it: submit the same calls with Tx.fields({ nonce: ${of.nonce} }), and only one of the two can run`;
      return yield* new SignerError({
        reason: { _tag: "UnknownBatch" },
        message: `${asked} was asked to execute ${safeTxHash}, and did not say whether it sent it. ${again}`,
      });
    }
    if (execution === undefined) {
      const isThere = queue.get({ ...of }).pipe(
        Effect.as(true),
        // a queue that cannot say has it: the node says what becomes of the transaction
        Effect.catch((error) => Effect.succeed(error.reason._tag !== "NotFound")),
      );
      if (!(yield* isGone(id, QUEUE, isThere))) return pending;
      if (isUsed) {
        return yield* new SignerError({
          reason: { _tag: "UnknownBatch" },
          message: `The queue does not have the transaction ${safeTxHash} of ${safe}, and the Safe has used its nonce ${of.nonce}. The node does not say yet whether it was with this one: look at the Safe before you pay again`,
        });
      }
      return yield* new SignerError({
        reason: { _tag: "UnknownBatch" },
        message: `The queue does not have the transaction ${safeTxHash} of ${safe}, and the Safe did not run it. Submit the same calls with Tx.fields({ nonce: ${of.nonce} }): it is the same transaction, which can run once`,
      });
    }
    if (execution._tag === "Handle") {
      if (sender === undefined) return pending;
      const told = yield* sender.status(execution);
      // who was to send it did something else: the signature that is in it can still be used
      return told._tag === "Dropped" && of.signedBy !== undefined
        ? yield* new SignerError({
            reason: { _tag: "UnknownBatch" },
            message: `What was to execute ${safeTxHash} was dropped. Its owner signed it: submit the same calls with Tx.fields({ nonce: ${of.nonce} }), and only one of the two can run`,
          })
        : told;
    }
    const [hash] = execution.hashes;
    const isThere = Effect.map(ask(getTransactionByHash(hash!)), (found) => found !== null);
    if (!(yield* isGone(id, NODE, isThere))) return pending;
    return yield* new SignerError({
      reason: { _tag: "UnknownBatch" },
      message: `The node does not know the transaction ${hash}, which ${execution.from} sent to execute ${safeTxHash}, and the Safe did not run it. It may still be mined: look at that account before you submit again`,
    });
  });

  /** Where a handle of this signer stands. */
  const status = Effect.fnUntraced(function* (
    handle: Tx.Handle,
  ): Effect.fn.Return<Tx.Handle.Status, Failure | SignerError | Transport.Error, Reads> {
    const sent = read(handle);
    if (Option.isNone(sent) || sent.value.safe !== safe) {
      return yield* new SignerError({
        reason: { _tag: "UnknownBatch" },
        message: `This handle was not given by the signer of the Safe ${safe}`,
      });
    }
    // a wallet may be on another chain by now, where the same Safe has used this nonce for its own
    yield* onItsChain(sent.value);
    const found = yield* staying(sent.value.chainId)(outcome(sent.value));
    // what was sent did come to nothing, also when someone can execute it again
    const ended = found._tag === "Open" ? found.sent : found;
    const isUsed = found._tag === "Open" && found.isUsed === true;
    if (ended === undefined) return yield* waiting(handle, sent.value, isUsed);
    asked.delete(handle.id);
    const runs = isUsed ? "used" : found._tag === "Open" ? sent.value.nonce : "never";
    (yield* Runs)?.(handle.id, runs);
    switch (ended._tag) {
      case "Executed":
        return { _tag: "Included", hashes: [ended.hash] };
      case "Replaced":
        return { _tag: "Dropped", replacedBy: ended.by };
      case "Reverted":
        return { _tag: "Reverted", hashes: [ended.hash] };
      case "Failed":
        // its transaction is a success, which says nothing of the calls: this does. The Safe does
        // not say what they reverted with
        return { _tag: "Reverted", hashes: [ended.hash], data: "0x" };
    }
  });

  // --- what is signed ----------------------------------------------------------------

  /**
   * The signature of the Safe for a digest: that of its one owner who has to sign. `data` is what
   * the digest is of, when it can name a chain.
   */
  const signed = (
    account: Address.Address,
    digest: Result.Result<Hash.Hash, { readonly message: string }>,
    data?: Typed,
  ): Effect.Effect<Hex.Hex, SignerRejected | SignerError> =>
    Effect.gen(function* () {
      yield* isItself(account);
      const hash = yield* Effect.mapError(
        Effect.fromResult(digest),
        ({ message }) => new SignerError({ reason: { _tag: "Unknown" }, message }),
      );
      const of = { safe, chainId: yield* transportChainId };
      if (data !== undefined) yield* signsOn(of.chainId, data);
      const now = yield* standing(safe);
      if (now.threshold > 1) {
        return yield* new SignerError({
          reason: { _tag: "Unauthorized" },
          message: `The Safe ${safe} signs with ${now.threshold} owners, and this signer is one: have each of them sign Safe.messageTypedData, and make one signature of theirs with Safe.pack`,
        });
      }
      const by = yield* ownerAmong(safe, now.owners, yield* signer.accounts, owner);
      const confirmation = yield* signedBy(signer, by, now.version, {
        data: messageTypedData({ ...of, digest: hash }),
        bytes: messageBytesOf({ address: safe, chainId: of.chainId, version: now.version }, hash),
      });
      return yield* Effect.fromResult(pack([confirmation]));
    }).pipe(
      ofSigner,
      // a message is of no chain that its caller names: the Safe is on that of this layer
      Effect.provide(Context.add(around, Transport.Transport, transport)),
    );

  return {
    signer: {
      accounts: Effect.succeed([safe]),
      signMessage: (account, message) => signed(account, Message.digest({ raw: message })),
      signTypedData: (account, data) => signed(account, TypedData.digest(data), data),
    },
    sender: {
      accounts: Effect.succeed([safe]),
      capabilities: (account) =>
        Effect.as(isItself(account), {
          atomic: "supported",
          unattended: false,
          creates: false,
          all: {},
        } as const),
      replace: irreplaceable("its owners reject it on the page of the Safe"),
      submit: own((request) =>
        submit(request).pipe(
          inTurn,
          Effect.catchTag("AbiError", ({ message }) =>
            Effect.fail(new SignerError({ reason: { _tag: "Unknown" }, message })),
          ),
          ofSafe,
          Effect.provide(around),
        ),
      ),
      status: (handle) => Effect.provide(ofSigner(status(handle)), around),
      delegates: () =>
        never((delegate, verb) => (verb === "sent" ? undelegated(delegate) : unsigned())),
      signTransaction: () => Effect.fail(unsigned()),
    },
  };
});

const isOfQueue = (error: unknown): error is SafeQueueError =>
  Predicate.isTagged(error, "SafeQueueError");

/** Says what to do when the queue cannot tell the next nonce. */
const unlessGiven = <A, E, R>(nonce: Effect.Effect<A, E | SafeQueueError, R>) =>
  Effect.mapError(nonce, (error) =>
    isOfQueue(error)
      ? new SignerError({
          reason: { _tag: "Unknown" },
          message: `${error.message}. The next nonce of the Safe is read there: give one with Tx.fields({ nonce }) to go on without it`,
          cause: error,
        })
      : (error as Exclude<E, SafeQueueError>),
  );

/** A Safe that its owner signs for, and executes for when that is enough. */
export const signer = (
  safe: Address.Address,
  options: Safe.SignerOptions = {},
): Layer.Layer<
  Signer | Sender,
  never,
  Signer | Sender | SafeQueue | Call.Reader | Transport.Transport
> => both(Effect.flatMap(Sender, (sender) => build(safe, options, sender)));

/** A Safe that its owner signs for, and executes nothing for. */
export const proposer = (
  safe: Address.Address,
  options: Safe.SignerOptions = {},
): Layer.Layer<Signer | Sender, never, Signer | SafeQueue | Call.Reader | Transport.Transport> =>
  both(build(safe, options, undefined));
