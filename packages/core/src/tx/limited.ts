/**
 * The time limit of a send, a submit and a wait. Giving up takes nothing back, so what it fails with
 * says what may have left:
 *
 * ```text
 * nothing left, and no wallet was asked      SignerError TimedOut: nothing was sent
 * a wallet was asked, and did not answer     TxLost TimedOut. Its prompt is still open. Of a batch it
 *                                            has the handle: the id was chosen before it was asked
 * it left from here, or is waited for        TxLost TimedOut, with the pending, and the receipts of
 *                                            what is in a block already
 * a part of a list left, and no more         TxPartial: what left, and the first call that did not
 * a signer of a program was asked            TxLost TimedOut, whatever it did since: only a signer of
 *                                            this library can say that nothing left, or which calls
 * ```
 */
import { Clock, Duration, Effect } from "effect";
import { type Left, Limit, type Listener, muted } from "../internal/limit.ts";
import type * as Receipt from "../rpc/shapes/chain/Receipt.ts";
import { SignerError } from "../signer/errors.ts";
import { Deadline } from "../transport/deadline.ts";
import { TxLost, TxPartial } from "./errors.ts";
import type { Step } from "./Tx.ts";

/** Where things stood when the time was over. */
export interface Reached {
  readonly left: Left;
  readonly receipts: ReadonlyArray<Receipt.Receipt>;
}

/** The failure of a limit that is over, for the calls that were signed for, `after` others or not. */
export const timedOut = (
  { left, receipts }: Reached,
  step?: Pick<Step<unknown, unknown>, "calls" | "atomic">,
  after = false,
): SignerError | TxLost | TxPartial => {
  const reason = { _tag: "TimedOut" } as const;
  const over = "The time limit was over";
  // the cause of a `TxPartial`, which says itself what went out
  const stopped = new SignerError({ reason, message: over });
  if (left === "nothing") {
    if (after) return stopped;
    return new SignerError({ reason, message: `${over} before anything left: nothing was sent` });
  }
  if (left === "unnamed") return new TxLost({ reason, receipts: [] });
  if (left._tag === "Handle") return new TxLost({ reason, pending: left, receipts });
  const { hashes } = left;
  if (step !== undefined && !step.atomic && hashes.length < step.calls.length) {
    return new TxPartial({ sent: left, receipts, failedAt: hashes.length, cause: stopped });
  }
  const transaction = hashes.find((hash) =>
    receipts.every(({ transactionHash }) => transactionHash !== hash),
  );
  return new TxLost({
    reason,
    pending: left,
    receipts,
    ...(transaction !== undefined && { transaction }),
  });
};

/** Runs what may send for as long as the limit says, then gives what `over` makes of it. */
export const limited = <A, E, R, B, E2, R2>(
  work: Effect.Effect<A, E, R>,
  limit: Duration.Input | undefined,
  over: (reached: Reached) => Effect.Effect<B, E2, R2>,
): Effect.Effect<A | B, E | E2, R | R2> =>
  limit === undefined
    ? // within a signer or a hook of a program, it is no send of whoever listens
      Effect.updateService(work, Limit, (outer) => outer && muted(outer))
    : Effect.flatMap(Clock.currentTimeMillis, (now) => {
        let isOver = false;
        let left: Left = "nothing";
        let receipts: Reached["receipts"] = [];
        const listener: Listener = {
          isOver: () => isOver,
          within: () => muted(listener),
          leaves: (now) => {
            if (isOver) return now === "nothing";
            left = now;
            receipts = [];
            return true;
          },
          mined: (now) => {
            receipts = now;
          },
        };
        return work.pipe(
          Effect.provideService(Limit, listener),
          // a wallet that has a place for it is told when nobody waits any more
          Effect.updateService(Deadline, (outer) =>
            Math.min(outer ?? Number.POSITIVE_INFINITY, now + Duration.toMillis(limit)),
          ),
          Effect.timeoutOrElse({
            duration: limit,
            // read once what ran was interrupted: it may have left something at the last moment
            orElse: () => {
              isOver = true;
              return over({ left, receipts });
            },
          }),
        );
      });
