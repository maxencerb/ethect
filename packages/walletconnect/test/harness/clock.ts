/** A machine that sleeps, for a test: the time goes on, and no timer runs until it is awake. */
import { Clock, Effect } from "effect";

/** Runs a program on a machine that sleeps for as many milliseconds as it is told. */
export const drowsy = <A, E, R>(
  program: (sleep: (millis: number) => void) => Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R> =>
  Clock.clockWith((awake) => {
    let slept = 0;
    const now = () => awake.currentTimeMillisUnsafe() + slept;
    const nanos = () => BigInt(now()) * 1_000_000n;
    // the rest is the clock of the test, which `TestClock.adjust` moves
    const clock: Clock.Clock = Object.assign(Object.create(awake) as Clock.Clock, {
      currentTimeMillisUnsafe: now,
      currentTimeMillis: Effect.sync(now),
      currentTimeNanosUnsafe: nanos,
      currentTimeNanos: Effect.sync(nanos),
    });
    return Effect.provideService(
      program((millis) => void (slept += millis)),
      Clock.Clock,
      clock,
    );
  });
