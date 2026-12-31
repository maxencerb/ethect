/**
 * Where a transaction of a Safe stands.
 *
 * ```text
 * the node     what became of it, whoever executed it (outcome.ts), and the Safe: its owners now.
 *              Once its nonce is used, no owner is said to be waited for
 * the queue    who signed it. The hash it gives is computed again, and each signature is checked
 *   it has none of this hash     the signatures the transaction itself has. "Missing" for a handle,
 *                                which has none: the node is asked once more before, since a queue
 *                                lets go of what was executed
 *   it lies, or does not answer  a failure, unless the node says that it is over
 * the node     approvedHashes(owner, hash), of the owners who did not sign
 * ```
 */
import { type Duration, Effect, Option, Result, Schedule, Stream } from "effect";
import { staying } from "../internal/onChain.ts";
import { SafeError, type SafeQueueError } from "../internal/safeError.ts";
import type * as Transport from "../transport/service.ts";
import type { TransportUnknownChain } from "../transport/unknownChain.ts";
import type * as Tx from "../tx/Tx.ts";
import { besideSend } from "../tx/unsent.ts";
import { approvedBy, onItsChain, type Reads, type Standing, standing } from "./account.ts";
import { confirmed } from "./confirmations.ts";
import { isOver, pauses } from "./waiting.ts";
import { read, type Sent } from "./handle.ts";
import { outcome, type Outcome } from "./outcome.ts";
import type * as Safe from "./Safe.ts";
import { SafeQueue } from "./queue/service.ts";
import { checked, ofEntry, sinceOf } from "./transaction.ts";

/** What is followed: where to look for it, and the transaction when that is what was given. */
interface Followed {
  readonly of: Sent;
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
  return Option.match(read(given), {
    onSome: (of) => Effect.succeed({ of }),
    onNone: () =>
      Effect.fail(
        new SafeError({
          reason: { _tag: "Unreadable" },
          message:
            "This was not submitted with Safe.signer, nor given by Safe.propose: in a page opened in Safe{Wallet}, ask SafeApp.status",
        }),
      ),
  });
};

type Failure = SafeError | SafeQueueError | TransportUnknownChain | Transport.Error;

/** The state of a transaction, from what became of it and who signed. */
const stated = (
  progress: Safe.Progress,
  found: Outcome,
  isMissing: boolean,
): Safe.Status | Safe.Missing => {
  switch (found._tag) {
    case "Executed":
      return { _tag: "Executed", ...progress, hash: found.hash };
    case "Failed":
    case "Reverted":
      return { _tag: "Failed", ...progress, hash: found.hash };
    case "Replaced":
      return { _tag: "Replaced", ...progress };
    case "Open": {
      if (found.isUsed) return { _tag: "NonceUsed", ...progress };
      if (isMissing) return { _tag: "Missing", ...progress };
      const isSigned = progress.confirmedBy.length >= progress.required;
      return { _tag: isSigned ? "Confirmed" : "Confirming", ...progress };
    }
  }
};

/** Where a transaction stands, and what the Safe was when it was read. */
const looking: (
  followed: Followed,
) => Effect.Effect<
  { readonly status: Safe.Status | Safe.Missing; readonly now: Standing },
  Failure,
  SafeQueue | Reads
> = Effect.fnUntraced(function* ({ of, transaction }) {
  yield* onItsChain(of);
  const {
    safe,
    safeTxHash,
    nonce,
    since,
    execution,
    asked = execution?.from,
    signedBy = asked,
  } = of;
  const queue = yield* SafeQueue;
  const [now, first, queued] = yield* Effect.all(
    [standing(safe), outcome(of), Effect.result(queue.get({ ...of }))],
    { concurrency: "unbounded" },
  );
  const isAbsent = Result.isFailure(queued) && queued.failure.reason._tag === "NotFound";
  // left to the owners, and nobody has it
  const isMissing = isAbsent && transaction === undefined && asked === undefined;
  const found = first._tag === "Open" && isMissing ? yield* outcome(of) : first;
  if (found._tag === "Open" && Result.isFailure(queued) && !isAbsent) return yield* queued.failure;
  const read = Result.flatMap(queued, (entry) => ofEntry(of, entry, since));
  // what the node says is over is over, whatever the queue says of it
  if (found._tag === "Open" && Result.isFailure(read) && !isAbsent) return yield* read.failure;
  const entry = Result.getOrUndefined(read);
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
  const status = stated(progress, found, isMissing);
  return { status, now };
});

/** The same Safe is on many chains, and a wallet can be moved while it is asked. */
const looked = (followed: Followed) => staying(followed.of.chainId)(looking(followed));

/** Where a transaction stands. */
export const status = (
  given: Tx.Pending | Safe.Transaction,
): Effect.Effect<Safe.Status | Safe.Missing, Failure, SafeQueue | Reads> =>
  besideSend(Effect.map(Effect.flatMap(followed(given), looked), ({ status }) => status));

/**
 * The same, asked again and again. A text may say that its transaction was made at a later block
 * than it was: once it was seen open, its execution is looked for from there.
 */
const again = (
  given: Tx.Pending | Safe.Transaction,
): Effect.Effect<Safe.Status | Safe.Missing, Failure, SafeQueue | Reads> => {
  let known: Followed | undefined;
  return Effect.gen(function* () {
    known ??= yield* followed(given);
    const { status, now } = yield* looked(known);
    const { of } = known;
    if (!isOver(status) && of.since.block > now.block) {
      known = { ...known, of: { ...of, since: sinceOf(now) } };
    }
    return status;
  });
};

/** Whether the next answer may be better, however long it takes: nothing answered, or not now. */
const passes = (error: Failure): boolean =>
  error._tag === "TransportError" ||
  (error._tag === "SafeQueueError" &&
    (error.reason._tag === "Unavailable" || error.reason._tag === "RateLimited"));

/** Where a transaction stands, now and each time it changes, until nothing can happen to it. */
export const changes = (
  given: Tx.Pending | Safe.Transaction,
  options?: { readonly interval?: Duration.Input },
): Stream.Stream<Safe.Status | Safe.Missing, Failure, SafeQueue | Reads> =>
  Stream.suspend(() => following(again(given), options));

const following = (
  asked: Effect.Effect<Safe.Status | Safe.Missing, Failure, SafeQueue | Reads>,
  options?: { readonly interval?: Duration.Input },
): Stream.Stream<Safe.Status | Safe.Missing, Failure, SafeQueue | Reads> =>
  asked.pipe(
    Effect.retry({ while: passes, schedule: pauses }),
    // what a node refuses once it may take the next time, and what it always refuses is said
    Effect.retry({
      while: (error) => error._tag === "RpcError",
      schedule: Schedule.upTo(pauses, { times: 4 }),
    }),
    besideSend,
    (asked) => Stream.fromEffectSchedule(asked, Schedule.spaced(options?.interval ?? "15 seconds")),
    Stream.changes,
    Stream.takeUntil(isOver),
  );
