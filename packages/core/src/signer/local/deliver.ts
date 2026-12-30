/**
 * Handing a signed transaction to the network. A node accepts it, refuses it, or does not answer:
 * `refusals.ts` says which errors are refusals, and any other is no answer. It fails only
 * when nothing was sent. An answer that was lost makes everything after it a guess: the hash is
 * then given in doubt, for a wait to say what became of it. A refusal would have the caller sign
 * again a transaction that may be mined.
 *
 * Nobody says that an answer was lost when the platform sends the request again by itself: Chromium
 * does, a POST too, when a connection closes before the headers of the answer. So the first refusal
 * that is heard may be that of a second copy, and the first one is mined. Once the nonce is used,
 * only a block with another transaction at it proves that this one is not there.
 *
 * ```text
 * eth_sendRawTransaction, or a `Tx.Broadcast` of the program
 *   a hash                       the hash
 *   a receipt                    the hash, and the receipt goes to the wait. That of another
 *                                transaction is no answer
 *   not mined in time (4)        the hash: the node has it (EIP-7966)
 *   no answer                    the same bytes again, for 2 minutes, then the hash, in doubt
 *   words that nobody knows      the same bytes again, for 3 seconds. The same to the end: as any
 *                                other refusal, or as "nonce too low" when they speak of a nonce
 *   over its rate, HTTP 429,     the same bytes again, for 2 minutes, then the failure: it did not
 *   or never reached               take them, so no answer is lost
 *   no right, HTTP 401 and 403   the failure
 *   "in-flight transaction       the same bytes again, for 2 minutes, then the refusal: the node
 *   limit reached for              takes them once the one before is mined (EIP-7702). `Held` runs
 *   delegated accounts"            each time: the one before may be a nonce that was given back
 *   "address already reserved"   the same: blobs wait for what has none, and the reverse (EIP-4844)
 *   "nonce too high", of blobs   the same: the one before them is on its way to the node, which
 *                                  holds no blobs past a gap
 *   "already known"              eth_getTransactionByHash. Not there: the same bytes again, for
 *                                15 seconds, then the hash
 *   "nonce too low"              what is at the nonce, asked for 3 seconds: the node may be late
 *                                  this one                       the hash
 *                                  another one, in a block        the refusal
 *                                  nobody says                    the hash, in doubt
 *   "transaction type not        the same, but the refusal when the nonce is not used: a node in
 *   supported" (EIP-7702)          front of others may say it of what one of them took
 *   another refusal              the same, asked once when the nonce is not used: then the refusal.
 *                                  A node may look at the balance, or at the fees, before the nonce
 *   one of the request, as       the refusal: no pool ever read it
 *   "invalid params"
 *   any refusal, after an        eth_getTransactionByHash
 *   answer that was lost, or       there           the hash
 *   words that nobody knows        anything else   the hash, in doubt
 *
 * What is at the nonce, the first two at once:
 *   eth_getTransactionByHash                        there: it is this one
 *   eth_getTransactionCount(account, "latest")      not past the nonce: it is not used
 *   eth_getBlockByNumber("latest"), then the        the transaction of the account at this nonce,
 *   search of a wait: `tx/wait/replaced.ts`         in a block: this one, another one, or none
 *
 * The first time with `Tx.sync`, and no `Tx.Broadcast` of the program: `tx/sync.ts`
 *   eth_sendRawTransactionSync
 *   a receipt, not mined in      as above
 *   time, over its rate, or
 *   no answer
 *   any other error, 401, 403    eth_sendRawTransaction at once: the same bytes at one nonce are no
 *                                second payment. What the error leaves in doubt stays so, as above
 *   what is sent again goes with eth_sendRawTransaction
 * ```
 */
import { Cause, Context, Data, Duration, Effect, Schedule } from "effect";
import { latest } from "../../chain/heads.ts";
import type { CodecError } from "../../errors/CodecError.ts";
import type { RpcError } from "../../errors/RpcError.ts";
import { TransportError } from "../../errors/TransportError.ts";
import { ask } from "../../internal/ask.ts";
import * as Now from "../../internal/now.ts";
import { idIn } from "../../internal/quoted.ts";
import { Synced } from "../../internal/synced.ts";
import type * as Address from "../../primitives/Address.ts";
import type * as Hash from "../../primitives/Hash.ts";
import type * as Hex from "../../primitives/Hex.ts";
import { getTransactionCount } from "../../rpc/namespaces/eth/state.ts";
import { isGone, isRateLimited, isTaken, isUntaken } from "../../transport/failures.ts";
import type * as Receipt from "../../rpc/shapes/chain/Receipt.ts";
import * as Transport from "../../transport/service.ts";
import { sentBy } from "../../tx/wait/known.ts";
import { takerOf } from "../../tx/wait/replaced.ts";
import { Broadcast, toTheNode } from "./broadcast.ts";
import * as Refusals from "../refusals.ts";

const SEND = "eth_sendRawTransaction";

/** 200 ms, then twice as long each time up to 5 s. */
const pauses = Schedule.exponential("200 millis").pipe(
  Schedule.modifyDelay(({ duration }) =>
    Effect.succeed(Duration.min(duration, Duration.seconds(5))),
  ),
);

/** For a node that does not answer, or that says to wait. */
export const again = pauses.pipe(Schedule.upTo({ duration: "2 minutes" }), Now.counted);

/** For a node that says it has what it does not show: longer than a block of Ethereum. */
const shortly = pauses.pipe(Schedule.upTo({ duration: "15 seconds" }), Now.counted);

/**
 * What is done each time a node says that the account has something else to send first.
 * A strategy of nonces fills what it was given back below: the bytes would wait for that in vain.
 */
export const Held: Context.Reference<Effect.Effect<void, never, Transport.Transport>> =
  Context.Reference<Effect.Effect<void, never, Transport.Transport>>("@ethect/core/Signer/Held", {
    defaultValue: () => Effect.void,
  });

/** For a node that is late: another one may have mined what it does not have yet. */
const soon = Schedule.max([pauses, Schedule.recurs(4)]);

/** Words that nobody knows are heard again before they are believed: the same bytes, 3 seconds. */
export const heardAgain = <A, R>(sending: Effect.Effect<A, Transport.Error, R>) =>
  Effect.retry(sending, { while: Refusals.isUnknown, schedule: soon });

/** Whether a failure is no answer at all: the bytes may have arrived. */
export const isLost = (error: Transport.Error | CodecError): boolean =>
  error._tag === "CodecError"
    ? error.on === "result"
    : !Refusals.isRefusal(error, SEND) && !Refusals.isUnknown(error);

/**
 * Of several failures at once, the one that leaves a doubt: a broadcast to two nodes fails with
 * what both said, and the refusal of one says nothing of what the other took.
 */
const doubtFirst = <A, E extends Transport.Error | CodecError, R>(
  sending: Effect.Effect<A, E, R>,
) =>
  Effect.catchCause(sending, (cause) => {
    const failures = cause.reasons.filter(Cause.isFailReason);
    const doubt =
      failures.find(({ error }) => isLost(error)) ??
      failures.find(({ error }) => error._tag !== "CodecError" && Refusals.isUnknown(error));
    return Effect.failCause(doubt === undefined ? cause : Cause.fromReasons([doubt]));
  });

/**
 * Whether the same bytes may be taken the next time: nobody answered, nobody was reached, or the
 * node is over its rate.
 */
const isPassing = (error: Transport.Error): boolean =>
  isLost(error) || isRateLimited(error) || isGone(error);

/** The first byte of a transaction that carries blobs (EIP-4844). */
const BLOBS = "0x03";

/**
 * Whether the node takes the same bytes once another one of the account is mined, or has arrived.
 * Only blobs wait for one that is missing: of any other transaction, a nonce that is too high is a
 * refusal for good.
 */
const isAfter = (raw: Hex.Hex, error: Transport.Error): boolean => {
  const refusal = Refusals.of(error);
  return refusal === "busy" || (refusal === "nonceTooHigh" && raw.startsWith(BLOBS));
};

/**
 * Whether the node has the transaction, pending or mined. Only that is read
 * of its answer: a chain's own kind of transaction is one too.
 */
export const isKnown = (hash: Hash.Hash) =>
  Transport.Transport.use((transport) =>
    Effect.map(
      transport.request("eth_getTransactionByHash", [hash]),
      (transaction) => transaction !== null && transaction !== undefined,
    ),
  );

/** The node does not show the transaction. */
class Unseen extends Data.TaggedError("Unseen") {}

/** A signed transaction, and the account and the nonce it is of. */
export interface Signed {
  readonly raw: Hex.Hex;
  readonly hash: Hash.Hash;
  readonly from: Address.Address;
  readonly nonce: number;
}

/**
 * What a node has at the nonce of a transaction. `"unsaid"`: the nonce is used, and nobody says by
 * what. An authorization may have used it, or the node no longer has the block.
 */
type Found = "this" | "another" | "unused" | "unsaid";

/** What took a nonce that is used, found the way a wait finds it. */
const taken = Effect.fnUntraced(function* ({ hash, from, nonce }: Signed) {
  const head = yield* latest;
  if (head === undefined) return "unsaid";
  const taker = yield* takerOf(hash, { from, nonce }, undefined, head);
  const transaction = "refused" in taker ? undefined : taker.transaction;
  if (transaction?.hash === hash) return "this";
  // one that does not say what it carries may count its nonces apart
  return transaction === undefined || sentBy(transaction) === undefined ? "unsaid" : "another";
});

const found = Effect.fnUntraced(function* (
  signed: Signed,
): Effect.fn.Return<Found, Transport.Error, Transport.Transport> {
  const count = ask(getTransactionCount(signed.from, "latest"));
  const [isThis, used] = yield* Effect.all([isKnown(signed.hash), Effect.exit(count)], {
    concurrency: "unbounded",
  });
  if (isThis) return "this";
  if ((yield* used) <= signed.nonce) return "unused";
  return yield* Effect.orElseSucceed(taken(signed), () => "unsaid" as const);
});

/** What a node has at a nonce is no answer yet. */
class Unsure extends Data.TaggedError("Unsure")<{ readonly found: Found }> {}

/** The same, asked again for a few seconds until it is sure. The last answer, when it never is. */
const foundSoon = (signed: Signed, isSure: (found: Found) => boolean) =>
  found(signed).pipe(
    Effect.flatMap((found) => (isSure(found) ? Effect.succeed(found) : new Unsure({ found }))),
    Effect.retry({ while: (error) => error._tag === "Unsure", schedule: soon }),
    Effect.catchTag("Unsure", ({ found }) => Effect.succeed(found)),
  );

/** A transaction that was handed over: nothing else is to be signed in its place. */
export interface Delivered {
  readonly hash: Hash.Hash;
  /** Why nobody says that a node has it: the answer that was lost. It may never have arrived. */
  readonly doubt?: Transport.Error;
}

/**
 * Whether a node that is to hold its answer refuses, in any words. Its silence is none, nor is "not
 * mined in time".
 */
const refusesToHold = (error: Transport.Error | CodecError): error is Transport.Error =>
  error._tag !== "CodecError" &&
  !isRateLimited(error) &&
  !isTaken(error) &&
  (error._tag === "RpcError" || (isUntaken(error) && !isGone(error)));

const ofAnother = (hash: Hash.Hash, { transactionHash }: Receipt.Receipt) =>
  new TransportError({
    reason: { _tag: "MalformedResponse", body: null },
    message: `The answer to the transaction ${hash} is the receipt of another one, ${idIn(transactionHash)}`,
  });

/**
 * Sends signed bytes through `Tx.Broadcast`, and gives the hash of the transaction once a node has
 * it, or may have it. A broadcast that answers with no hash gave no answer: its `CodecError` is
 * read as one.
 *
 * "already known" is not believed at once. Nethermind says it, until the next block, of what it
 * has just refused. A private relay says it of what it hides, which is why the hash is given in
 * the end. The refusal that comes after it is believed, unless the nonce is used by then: what
 * the node had is mined.
 */
export const deliver: (
  signed: Signed,
) => Effect.Effect<Delivered, Transport.Error, Transport.Transport> = Effect.fnUntraced(
  function* (signed) {
    const { raw, hash } = signed;
    const { send } = yield* Broadcast;
    const held = yield* Held;
    const synced = yield* Synced;
    let first = (yield* toTheNode) ? yield* synced?.first ?? Effect.undefined : undefined;
    const sure: Delivered = { hash };
    /** What came instead of the last answer that was lost. */
    let lost: Transport.Error | undefined;
    /** The same, of an answer in words that nobody knows. */
    let unknown: Transport.Error | undefined;
    /** Whether the node said once that it has the transaction. */
    let had = false;

    /** What an answer leaves for those after it. A refusal says nothing of the one before. */
    const hear = (error: Transport.Error) => {
      if (isLost(error)) lost = error;
      else if (Refusals.isUnknown(error)) unknown = error;
      had ||= Refusals.of(error) === "alreadyKnown";
    };

    const refused = Effect.fnUntraced(function* (error: RpcError) {
      const refusal = Refusals.of(error);
      const isUnknown = Refusals.isUnknown(error);
      // the calls of a batch may go one by one after it: they would be paid twice
      const isUntyped = Refusals.isWithoutDelegation(error);
      // what was said again to the end is no doubt about itself
      const doubt = lost ?? (isUnknown ? undefined : unknown);
      if (refusal === "alreadyKnown" || doubt !== undefined) {
        const there = yield* Effect.orElseSucceed(isKnown(hash), () => false);
        if (there) return sure;
        // a node that does not have it proves nothing: it may be behind
        return doubt === undefined || refusal === "alreadyKnown"
          ? yield* new Unseen()
          : { hash, doubt };
      }
      const isUsed = refusal === "nonceTooLow" || Refusals.isMaybeTwice(error);
      // the node had it: it is mined, or waits
      if (had && (isUsed || isRateLimited(error))) return sure;
      if (!had && refusal === undefined && !isUnknown && !isUntyped) return yield* error;
      // "not used" is what a node that is late says too
      const isSure = (found: Found) =>
        found === "unused" ? !(isUsed || isUntyped) : found !== "unsaid";
      const at = yield* Effect.result(foundSoon(signed, isSure));
      if (at._tag === "Failure") {
        // what a node refuses for its fee or its funds is most of the time what was sent once
        const isPlain = !had && refusal !== undefined && !isUsed;
        return isPlain ? yield* error : { hash, doubt: at.failure };
      }
      if (at.success === "this") return sure;
      const isRefused = at.success === "another" || (at.success === "unused" && !isUsed);
      return isRefused ? yield* error : { hash, doubt: error };
    });

    /** The bytes, handed over once. A receipt that comes with the answer is the wait's. */
    const sending = Effect.suspend(() => {
      const now = first;
      first = undefined;
      if (now === undefined) return send(raw);
      return Effect.catchIf(now(raw), refusesToHold, (error) => {
        hear(error);
        return send(raw);
      });
    }).pipe(
      Effect.flatMap((answer) => {
        if (typeof answer !== "object" || answer === null) return Effect.succeed(sure);
        if (answer.transactionHash !== hash) return Effect.fail(ofAnother(hash, answer));
        synced?.receipts.set(hash, answer);
        return Effect.succeed(sure);
      }),
      // it has it, and held its answer for as long as it may
      Effect.catchIf(
        (error) => error._tag !== "CodecError" && isTaken(error),
        () => Effect.succeed(sure),
      ),
    );

    return yield* ask(doubtFirst(sending)).pipe(
      Effect.tapError((error) => Effect.sync(() => hear(error))),
      Effect.tapError((error) => (isAfter(raw, error) ? held : Effect.void)),
      heardAgain,
      Effect.retry({ while: (error) => isPassing(error) || isAfter(raw, error), schedule: again }),
      Effect.catch(
        (error): Effect.Effect<Delivered, Transport.Error | Unseen, Transport.Transport> => {
          if (error._tag === "RpcError" && !isLost(error)) return refused(error);
          const doubt = lost ?? unknown;
          return doubt === undefined ? Effect.fail(error) : Effect.succeed({ hash, doubt });
        },
      ),
      Effect.retry({ while: (error) => error._tag === "Unseen", schedule: shortly }),
      Effect.catchTag("Unseen", () =>
        Effect.sync(() => (lost === undefined ? sure : { hash, doubt: lost })),
      ),
    );
  },
);
