import { Clock, Effect } from "effect";

/** The clock of a machine whose date somebody moved: the time that goes by is the same. */
export const dated =
  (millis: number) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Clock.clockWith((real) => {
      const now = () => real.currentTimeMillisUnsafe() + millis;
      const nanos = () => real.currentTimeNanosUnsafe() + BigInt(millis) * 1_000_000n;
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
