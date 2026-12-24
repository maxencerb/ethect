/**
 * The reads of a node issued together, with no window: those issued before the
 * code that issued them gives the thread back. They leave in one microtask.
 *
 * ```text
 * the first read        opens a batch, and queues the microtask that sends it
 * a read before then    joins it: those of fibers started together, and of programs run together
 * one with another      opens a batch of its own: it does not wait as long as the others, or is
 * `Timeout`, `Retries`  not asked again as they are
 * a read that gives up  leaves it; a batch that every read left sends nothing
 * the batch             is asked in the context of its first read, in the span of its readers
 *                       when they share one, else in none with a link to each (`spans.ts`)
 * ```
 *
 * No clock is read, and no turn of the scheduler is waited for: a read alone
 * waits only for the end of the code that issued it.
 */
import { Context, Effect, Equal, Exit } from "effect";
import type * as Revert from "../../contract/Revert.ts";
import type * as Hex from "../../primitives/Hex.ts";
import { Retries } from "../../transport/retries.ts";
import type { Error, Transport } from "../../transport/service.ts";
import { Timeout } from "../../transport/timeout.ts";
import type { Request as Read } from "../Reader.ts";
import type { Outcome } from "./outcome.ts";
import { ofReaders } from "./spans.ts";

/** Answers the reads of a batch: an outcome for each, in order. */
export type Answer = (
  reads: ReadonlyArray<Read>,
) => Effect.Effect<ReadonlyArray<Outcome>, never, Transport>;

/** A read in a batch, and how the fiber that waits for it goes on. */
interface Waiting {
  readonly read: Read;
  /** The context it was read in: its span. */
  readonly context: Context.Context<Transport>;
  readonly resume: (outcome: Effect.Effect<Hex.Hex, Revert.Unknown | Error>) => void;
}

/** How long a read waits for its node, when it says, and how it is asked again: the same for all who share a request. */
export const patienceOf = (context: Context.Context<never>) =>
  [Context.getOrUndefined(context, Timeout), Context.get(context, Retries)] as const;

/** The reads waiting for the microtask, and the context they are asked in. */
interface Batch {
  readonly context: Context.Context<Transport>;
  readonly patience: ReturnType<typeof patienceOf>;
  readonly waiting: Set<Waiting>;
  /** Interrupts what answers it, once it has left. */
  stop?: () => void;
}

/**
 * Reads that wait for the others issued with them, then leave as `answer` says. `stops`:
 * whether an answer that every read gave up on is interrupted, as that of a `Call.all` is.
 */
export const collector = (answer: Answer, stops = false) => {
  let open: ReadonlyArray<Batch> = [];

  const send = (batch: Batch) => {
    open = open.filter((other) => other !== batch);
    const waiting = Array.from(batch.waiting);
    if (waiting.length === 0) return;
    const answered = answer(waiting.map(({ read }) => read)).pipe(
      ofReaders(waiting.map(({ context }) => context)),
    );
    batch.stop = Effect.runCallbackWith(batch.context)(answered, {
      // a defect is everyone's
      onExit: (exit) =>
        waiting.forEach(({ resume }, index) =>
          resume(Exit.isSuccess(exit) ? exit.value[index]! : Exit.failCause(exit.cause)),
        ),
    });
  };

  const batchOf = (context: Context.Context<Transport>): Batch => {
    const patience = patienceOf(context);
    const joined = open.find((batch) => Equal.equals(batch.patience, patience));
    if (joined !== undefined) return joined;
    const batch: Batch = { context, patience, waiting: new Set() };
    open = [...open, batch];
    queueMicrotask(() => send(batch));
    return batch;
  };

  /** A read, in the context it is made in: its span, and the node of the first read of a batch. */
  return (
    read: Read,
    context: Context.Context<Transport>,
  ): Effect.Effect<Hex.Hex, Revert.Unknown | Error, Transport> =>
    Effect.callback<Hex.Hex, Revert.Unknown | Error>((resume) => {
      const batch = batchOf(context);
      const { waiting } = batch;
      const entry = { read, resume, context };
      waiting.add(entry);
      return Effect.sync(() => {
        waiting.delete(entry);
        if (stops && waiting.size === 0) batch.stop?.();
      });
    });
};
