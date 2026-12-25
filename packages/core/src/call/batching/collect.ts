/**
 * The reads of a node issued together. With no window: those issued before the
 * code that issued them gives the thread back. They leave in one microtask.
 *
 * ```text
 * the first read        opens a batch, and queues the microtask that sends it. With a window,
 *                       the batch leaves once its clock says so
 * a read before then    joins it: those of fibers started together, and of programs run together
 * one with another      opens a batch of its own: it does not wait as long as the others, or is
 * `Timeout`, `Retries`  not asked again as they are
 * a read that gives up  leaves it; a batch that every read left is closed: it sends nothing, and
 *                       stops its clock
 * the batch             is asked in the context of its first read, in the span of its readers
 *                       when they share one, else in none with a link to each (`spans.ts`)
 * ```
 *
 * With no window no clock is read, and no turn of the scheduler is waited for: a read alone
 * waits only for the end of the code that issued it, under a test clock too.
 */
import { Context, Duration, Effect, Exit } from "effect";
import type * as Revert from "../../contract/Revert.ts";
import type * as Hex from "../../primitives/Hex.ts";
import { type Kept, Keeping } from "../../transport/keeping.ts";
import type { Error, Transport } from "../../transport/service.ts";
import { alike, patienceOf } from "../patience.ts";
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

/** The reads waiting for the microtask, and the context they are asked in. */
interface Batch {
  readonly context: Context.Context<Transport>;
  readonly patience: ReturnType<typeof patienceOf>;
  readonly waiting: Set<Waiting>;
  /** Interrupts its window, then what answers it once it has left. */
  stop?: () => void;
}

/**
 * Reads that wait for the others issued with them, then leave as `answer` says. `window`: how
 * long they wait, from the first of them. `stops`: whether an answer that every read gave up on
 * is interrupted, as that of a `Call.all` is.
 */
export const collector = (
  answer: Answer,
  { window = Duration.zero, stops = false }: { window?: Duration.Duration; stops?: boolean } = {},
) => {
  let open: ReadonlyArray<Batch> = [];

  const send = (batch: Batch) => {
    open = open.filter((other) => other !== batch);
    const waiting = Array.from(batch.waiting);
    if (waiting.length === 0) return;
    const answered = answer(waiting.map(({ read }) => read)).pipe(
      ofReaders(waiting.map(({ context }) => context)),
    );
    // those whose answer is to be kept: they share what is learnt of the answer
    const keeping = waiting.flatMap(({ context }) => Context.get(context, Keeping) ?? []);
    const kept: Kept | undefined = keeping.length === 0 ? undefined : { doubted: false };
    const context = Context.add(batch.context, Keeping, kept);
    batch.stop = Effect.runCallbackWith(context)(answered, {
      // a defect is everyone's
      onExit: (exit) => {
        if (kept?.doubted) for (const one of keeping) one.doubted = true;
        waiting.forEach(({ resume }, index) =>
          resume(Exit.isSuccess(exit) ? exit.value[index]! : Exit.failCause(exit.cause)),
        );
      },
    });
  };

  const batchOf = (context: Context.Context<Transport>): Batch => {
    const patience = patienceOf(context);
    const joined = open.find((batch) => alike(batch.patience, patience));
    if (joined !== undefined) return joined;
    const batch: Batch = { context, patience, waiting: new Set() };
    open = [...open, batch];
    const leave = () => send(batch);
    if (Duration.isZero(window)) queueMicrotask(leave);
    // on the clock of the first read, and in no fiber of a read: any of them can give up
    else batch.stop = Effect.runCallbackWith(context)(Effect.sleep(window), { onExit: leave });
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
        if (waiting.size > 0) return;
        const waits = open.includes(batch);
        open = open.filter((other) => other !== batch);
        if (waits || stops) batch.stop?.();
      });
    });
};
