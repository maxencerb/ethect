import { Clock, Effect } from "effect";

/**
 * The clock of a machine whose date somebody moved: the time that goes by is the same. A function
 * says by how much at each look, for a date that is moved while something runs.
 */
export const dated =
  (millis: number | (() => number)) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Clock.clockWith((real) => {
      const by = typeof millis === "number" ? () => millis : millis;
      const now = () => real.currentTimeMillisUnsafe() + by();
      const nanos = () => real.currentTimeNanosUnsafe() + BigInt(by()) * 1_000_000n;
      return Effect.provideService(effect, Clock.Clock, {
        currentTimeMillisUnsafe: now,
        currentTimeMillis: Effect.sync(now),
        currentTimeNanosUnsafe: nanos,
        currentTimeNanos: Effect.sync(nanos),
        monotonicTimeNanosUnsafe: () => real.monotonicTimeNanosUnsafe(),
        monotonicTimeNanos: real.monotonicTimeNanos,
        sleep: (duration) => real.sleep(duration),
      } as Clock.Clock);
    });
