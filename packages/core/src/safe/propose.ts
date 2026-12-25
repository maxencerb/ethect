/**
 * A transaction left to the other owners, and what waits for them.
 *
 * ```text
 * propose     the hash computed again, one signature at least, each one of a key checked
 *             SafeQueue.put. When its answer is lost, the queue may have it: the handle is given all
 *             the same, since a failure would have a program propose the same payment again
 * waiting     SafeQueue.waiting, and the Safe: its owners, its nonce
 *             each one is hashed again: under another hash than its own, nothing is given
 *             those whose nonce is used, and signatures that are not of an owner, are left out
 * nextNonce   one more than the last that an owner signed, or the Safe's next one. Then after those
 *             that are there, signed or not: a delegate of the Safe proposes with no signature of
 *             an owner. One at a far nonce that no owner signed holds nothing
 * ```
 */
import { Effect } from "effect";
import { chainId } from "../internal/chainId.ts";
import { SafeError, type SafeQueueError } from "../internal/safeError.ts";
import type * as Address from "../primitives/Address.ts";
import type * as Transport from "../transport/service.ts";
import type * as Tx from "../tx/Tx.ts";
import { type Reads, type Standing, standing } from "./account.ts";
import { confirmed } from "./confirmations.ts";
import { handleOf } from "./handle.ts";
import { bytesOf } from "./hash.ts";
import type * as Safe from "./Safe.ts";
import { SafeQueue } from "./queue/service.ts";
import type { Entry, Queued } from "./SafeQueue.ts";
import { byKey } from "./signatures.ts";
import { checked, ofEntry, sinceOf } from "./transaction.ts";

/** What a queue is given: what the transaction holds, and nothing read from it. */
const entryOf = ({ calls: _calls, since: _since, ...entry }: Safe.Transaction): Entry => entry;

/** What follows a transaction that was proposed. */
interface Left {
  readonly handle: Tx.Handle;
  readonly queued: Queued;
  /** Whether the queue said that it has it. */
  readonly isSure: boolean;
}

/** Leaves a transaction to the other owners. */
export const leave: (
  transaction: Safe.Transaction,
) => Effect.Effect<Left, SafeError | SafeQueueError, SafeQueue> = Effect.fnUntraced(
  function* (given) {
    const transaction = yield* checked(given);
    const { confirmations, safeTxHash } = transaction;
    if (confirmations.length === 0) {
      return yield* new SafeError({
        reason: { _tag: "NotEnough" },
        message: `No owner signed ${safeTxHash}: sign it first, with Safe.sign. A queue takes what an owner signed`,
      });
    }
    const bytes = yield* Effect.fromResult(bytesOf(transaction));
    const wrong = confirmations.find(
      (one) => one.contract !== true && byKey(bytes, one) === undefined,
    );
    if (wrong !== undefined) {
      return yield* new SafeError({
        reason: { _tag: "Signature" },
        message: `The signature of ${wrong.owner} is not one of ${safeTxHash}`,
      });
    }
    const left = yield* (yield* SafeQueue).put(entryOf(transaction)).pipe(
      Effect.map((queued) => ({ queued, isSure: true })),
      Effect.catchIf(
        (error) => error.mayHaveIt === true,
        ({ message }) =>
          Effect.as(
            Effect.logWarning(
              `The queue of ${transaction.safe} may have ${safeTxHash} or not, its answer was lost: ${message}. Safe.status says it`,
            ),
            { queued: "Unknown" as const, isSure: false },
          ),
      ),
    );
    return { handle: handleOf(transaction), ...left };
  },
);

/** Leaves a transaction to the other owners, and gives what follows it. */
export const propose = (
  transaction: Safe.Transaction,
): Effect.Effect<Safe.Proposed, SafeError | SafeQueueError, SafeQueue> =>
  Effect.map(leave(transaction), ({ handle, queued }) => ({ ...handle, queued }));

/** What waits for a Safe that was read, each under its own hash, whoever signed it. */
const inQueue: (
  safe: Address.Address,
  now: Standing,
) => Effect.Effect<
  ReadonlyArray<Safe.Transaction>,
  SafeError | SafeQueueError | Transport.Error,
  SafeQueue | Transport.Transport
> = Effect.fnUntraced(function* (safe, now) {
  const of = { safe, chainId: yield* chainId };
  const entries = yield* (yield* SafeQueue).waiting(of);
  const read = yield* Effect.forEach(entries, (entry) =>
    Effect.fromResult(ofEntry({ ...of, safeTxHash: entry.safeTxHash }, entry, sinceOf(now))),
  );
  return read.filter(({ fields }) => fields.nonce >= now.nonce);
});

/** The nonce after the last transaction that waits for a Safe that was read. */
export const after: (
  safe: Address.Address,
  now: Standing,
) => Effect.Effect<
  number,
  SafeError | SafeQueueError | Transport.Error,
  SafeQueue | Transport.Transport
> = Effect.fnUntraced(function* (safe, now) {
  const waiting = yield* inQueue(safe, now);
  let next = now.nonce;
  // the last one first: the signatures of those before it are not asked about
  for (const transaction of waiting.toSorted((a, b) => b.fields.nonce - a.fields.nonce)) {
    if ((yield* confirmed(transaction, now)).length === 0) continue;
    next = transaction.fields.nonce + 1;
    break;
  }
  const taken = new Set(waiting.map(({ fields }) => fields.nonce));
  while (taken.has(next)) next++;
  return next;
});

/** The nonce after the last transaction that waits. */
export const nextNonce = (
  safe: Address.Address,
): Effect.Effect<number, SafeError | SafeQueueError | Transport.Error, SafeQueue | Reads> =>
  Effect.flatMap(standing(safe), (now) => after(safe, now));

/** What the owners of a Safe still have to sign or execute. */
export const waiting: (
  safe: Address.Address,
) => Effect.Effect<
  ReadonlyArray<Safe.Transaction>,
  SafeError | SafeQueueError | Transport.Error,
  SafeQueue | Reads
> = Effect.fnUntraced(function* (safe) {
  const now = yield* standing(safe);
  const transactions = yield* inQueue(safe, now);
  const signed = yield* Effect.forEach(
    transactions,
    (transaction) =>
      Effect.map(confirmed(transaction, now), (confirmations) => ({
        ...transaction,
        confirmations,
      })),
    { concurrency: "unbounded" },
  );
  return signed.toSorted((a, b) => a.fields.nonce - b.fields.nonce);
});
