import { Clock, Effect } from "effect";

/**
 * Milliseconds, to say how long ago something was. They are of no date, and only go up: a machine
 * whose clock is set back an hour would wait that hour for something to be ten seconds old.
 */
export const now: Effect.Effect<number> = Effect.map(Clock.monotonicTimeNanos, (nanos) =>
  Number(nanos / 1_000_000n),
);
