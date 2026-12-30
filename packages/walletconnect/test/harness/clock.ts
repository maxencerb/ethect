/** The time of a test: a machine that sleeps, and what the clock of a test does not move. */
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

/**
 * Runs a program on a clock of whole milliseconds, as that of a computer. The clock of a test stops at the
 * end of each sleep, which is a part of one when a pause was drawn at random.
 */
export const whole = <A, E, R>(program: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
  Clock.clockWith((clock) => {
    const now = () => Math.floor(clock.currentTimeMillisUnsafe());
    const changed = { currentTimeMillisUnsafe: now, currentTimeMillis: Effect.sync(now) };
    const own: Clock.Clock = Object.assign(Object.create(clock) as Clock.Clock, changed);
    return Effect.provideService(program, Clock.Clock, own);
  });

/** How many turns of the event loop what was sent takes to arrive, be read, and be written down. */
const TURNS = 50;

/**
 * Lets all that is on its way arrive. The locks of the platform answer in the turns of the event
 * loop, which no `TestClock` moves. Turns and not milliseconds: a slow machine has as many.
 */
export const settled = Effect.promise(async () => {
  for (let turn = 0; turn < TURNS; turn++) await new Promise((resolve) => setImmediate(resolve));
});
