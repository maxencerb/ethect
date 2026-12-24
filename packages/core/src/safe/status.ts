/**
 * Where a transaction of a Safe stands.
 *
 * ```text
 * the node     what became of it, whoever executed it (outcome.ts), and the Safe: its owners now
 * the queue    who signed it. The hash it gives is computed again, and each signature is checked
 *   it has none of this hash     the signatures the transaction itself has
 *   it does not answer           a failure, unless the node says that it is over
 * the node     approvedHashes(owner, hash), of the owners who did not sign
 * ```
 */
import { type Duration, Effect, Option, Result, Schedule, Stream } from "effect";
import { SafeError, type SafeQueueError } from "../internal/safeError.ts";
import type * as Transport from "../transport/service.ts";
import type { TransportUnknownChain } from "../transport/unknownChain.ts";
import type * as Tx from "../tx/Tx.ts";
import { approvedBy, onItsChain, type Reads, standing } from "./account.ts";
import { confirmed } from "./confirmations.ts";
import { growing, isOver } from "./growing.ts";
import { submitted } from "./handle.ts";
import { outcome } from "./outcome.ts";
import type * as Safe from "./Safe.ts";
import { SafeQueue } from "./queue/service.ts";
import { checked, ofEntry } from "./transaction.ts";

/** What is followed: where to look for it, and the transaction when that is what was given. */
interface Followed {
  readonly of: Safe.Submitted;
  readonly transaction?: Safe.Transaction;
}

const followed = (given: Tx.Pending | Safe.Transaction): Effect.Effect<Followed, SafeError> => {
  if ("safeTxHash" in given) {
    return Effect.map(checked(given), (transaction) => {
      const { safe, chainId, safeTxHash, since } = transaction;
      const { nonce } = transaction.fields;
      return { transaction, of: { safe, chainId, safeTxHash, since, nonce } };
    });
  }
  return Option.match(submitted(given), {
    onSome: (of) => Effect.succeed({ of }),
    onNone: () =>
      Effect.fail(
        new SafeError({
          reason: "Unreadable",
          message:
            "This was not submitted with Safe.signer, nor given by Safe.propose: in a page opened in Safe{Wallet}, ask SafeApp.status",
        }),
      ),
  });
};

type Failure = SafeError | SafeQueueError | TransportUnknownChain | Transport.Error;

/** Where a transaction stands. */
export const status: (
  given: Tx.Pending | Safe.Transaction,
) => Effect.Effect<Safe.Status, Failure, SafeQueue | Reads> = Effect.fnUntraced(function* (given) {
  const { of, transaction } = yield* followed(given);
  yield* onItsChain(of);
  const { safe, safeTxHash, nonce, since, execution, signedBy = execution?.from } = of;
  const queue = yield* SafeQueue;
  const [now, found, queued] = yield* Effect.all(
    [standing(safe), outcome(of), Effect.result(queue.get({ ...of }))],
    { concurrency: "unbounded" },
  );
  if (found._tag === "Open" && Result.isFailure(queued) && queued.failure.reason !== "NotFound") {
    return yield* queued.failure;
  }
  const entry = Result.isSuccess(queued)
    ? yield* Effect.fromResult(ofEntry(of, queued.success, since))
    : undefined;
  const known = transaction ?? entry;
  const signed =
    known === undefined
      ? []
      : yield* confirmed(
          {
            ...known,
            confirmations: [...(entry?.confirmations ?? []), ...(transaction?.confirmations ?? [])],
          },
          now,
        );
  const signers = new Set(signed.map(({ owner }) => owner));
  // who executed it at once signed it, or sending it was their approval
  if (signedBy !== undefined && now.owners.includes(signedBy)) signers.add(signedBy);
  const silent = now.owners.filter((owner) => !signers.has(owner));
  for (const owner of yield* approvedBy(safe, safeTxHash, silent)) signers.add(owner);
  const confirmedBy = [...signers];
  const progress: Safe.Progress = {
    safeTxHash,
    nonce,
    required: now.threshold,
    confirmedBy,
    notYet: now.owners.filter((owner) => !signers.has(owner)),
  };
  if (found._tag !== "Open") return { ...progress, ...found };
  return {
    _tag: confirmedBy.length >= now.threshold ? "Confirmed" : "Confirming",
    ...progress,
  };
});

/** Whether the next answer may be better, however long it takes: nothing answered, or not now. */
const passes = (error: Failure): boolean =>
  error._tag === "TransportError" ||
  (error._tag === "SafeQueueError" &&
    (error.reason === "Unavailable" || error.reason === "RateLimited"));

/** Where a transaction stands, now and each time it changes, until nothing can happen to it. */
export const changes = (
  given: Tx.Pending | Safe.Transaction,
  options?: { readonly every?: Duration.Input },
): Stream.Stream<Safe.Status, Failure, SafeQueue | Reads> =>
  status(given).pipe(
    Effect.retry({ while: passes, schedule: growing }),
    // what a node refuses once it may take the next time, and what it always refuses is said
    Effect.retry({
      while: (error) => error._tag === "RpcError",
      schedule: Schedule.upTo(growing, { times: 4 }),
    }),
    (asked) => Stream.fromEffectSchedule(asked, Schedule.spaced(options?.every ?? "15 seconds")),
    Stream.changes,
    Stream.takeUntil(isOver),
  );
