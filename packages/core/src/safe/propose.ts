/**
 * A transaction left to the other owners, and what waits for them.
 *
 * ```text
 * propose     the hash computed again, one signature at least, each one of a key checked
 *             SafeQueue.put
 * waiting     SafeQueue.waiting, and the Safe: its owners, its nonce
 *             each one is hashed again: under another hash than its own, nothing is given
 *             those whose nonce is used, and signatures that are not of an owner, are left out
 * nextNonce   the same, without the signatures: one more than the last, or the Safe's next one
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
import type { Entry } from "./SafeQueue.ts";
import { byKey } from "./signatures.ts";
import { checked, ofEntry, sinceOf } from "./transaction.ts";

/** What a queue is given: what the transaction holds, and nothing read from it. */
const entryOf = ({ calls: _calls, since: _since, ...entry }: Safe.Transaction): Entry => entry;

/** Leaves a transaction to the other owners, and gives what follows it. */
export const propose: (
  transaction: Safe.Transaction,
) => Effect.Effect<Tx.Handle, SafeError | SafeQueueError, SafeQueue> = Effect.fnUntraced(
  function* (given) {
    const transaction = yield* checked(given);
    const { confirmations, safeTxHash } = transaction;
    if (confirmations.length === 0) {
      return yield* new SafeError({
        reason: "NotEnough",
        message: `No owner signed ${safeTxHash}: sign it first, with Safe.sign. A queue takes what an owner signed`,
      });
    }
    const bytes = yield* Effect.fromResult(bytesOf(transaction));
    const wrong = confirmations.find(
      (one) => one.contract !== true && byKey(bytes, one) === undefined,
    );
    if (wrong !== undefined) {
      return yield* new SafeError({
        reason: "Signature",
        message: `The signature of ${wrong.owner} is not one of ${safeTxHash}`,
      });
    }
    yield* (yield* SafeQueue).put(entryOf(transaction));
    return handleOf(transaction);
  },
);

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
export const after = (
  safe: Address.Address,
  now: Standing,
): Effect.Effect<
  number,
  SafeError | SafeQueueError | Transport.Error,
  SafeQueue | Transport.Transport
> =>
  Effect.map(inQueue(safe, now), (waiting) =>
    Math.max(now.nonce, ...waiting.map(({ fields }) => fields.nonce + 1)),
  );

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
