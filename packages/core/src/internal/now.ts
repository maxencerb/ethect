import { Clock, Context, Effect, Schedule } from "effect";

/**
 * Milliseconds, to say how long ago something was. They are of no date, and only go up: a machine
 * whose clock is set back an hour would wait that hour for something to be ten seconds old.
 */
export const now: Effect.Effect<number> = Effect.map(Clock.monotonicTimeNanos, (nanos) =>
  Number(nanos / 1_000_000n),
);

/** The same, read at once, on the clock of a context. */
export const nowIn = (context: Context.Context<never>): number =>
  Number(Context.get(context, Clock.Clock).monotonicTimeNanosUnsafe() / 1_000_000n);

/**
 * A schedule whose limits, `upTo` and `during`, count in {@link now}. Effect counts them on the
 * date: one that is set ahead ends them at once, and one that is set back makes them last as long.
 */
export const counted = <Output, Input, Error, Env>(
  schedule: Schedule.Schedule<Output, Input, Error, Env>,
): Schedule.Schedule<Output, Input, Error, Env> =>
  Schedule.fromStep(
    Effect.map(
      Schedule.toStep(schedule),
      (step) => (_, input: Input) => Effect.flatMap(now, (at) => step(at, input)),
    ),
  );
