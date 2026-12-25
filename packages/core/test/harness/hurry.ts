/**
 * A clock on which short pauses are short. A test against a node cannot have the test clock, since
 * a node takes its time, and one that waits for a next look or a next block waits for real.
 */
import { Clock, Duration, Effect, Layer } from "effect";

/**
 * The longest pause that is made short, in ms. Longer ones are time limits: a node has all of
 * theirs.
 */
const LONGEST = 5_000;

const ahead = (real: Clock.Clock, longest = LONGEST): Clock.Clock => {
  let ahead = 0;
  const millis = () => real.currentTimeMillisUnsafe() + Math.round(ahead);
  const nanos = () => BigInt(Math.round(ahead)) * 1_000_000n;
  return {
    currentTimeMillisUnsafe: millis,
    currentTimeMillis: Effect.sync(millis),
    currentTimeNanosUnsafe: () => real.currentTimeNanosUnsafe() + nanos(),
    currentTimeNanos: Effect.sync(() => real.currentTimeNanosUnsafe() + nanos()),
    monotonicTimeNanosUnsafe: () => real.monotonicTimeNanosUnsafe() + nanos(),
    monotonicTimeNanos: Effect.sync(() => real.monotonicTimeNanosUnsafe() + nanos()),
    sleep: (duration) => {
      const all = Duration.toMillis(duration);
      if (all > longest) return real.sleep(duration);
      // the clock is moved to the end of the pause: several at the same time end together
      return Effect.suspend(() => {
        const end = real.currentTimeMillisUnsafe() + ahead + all;
        return Effect.tap(real.sleep(Duration.millis(all / 10)), () =>
          Effect.sync(() => {
            ahead = Math.max(ahead, end - real.currentTimeMillisUnsafe());
          }),
        );
      });
    },
  };
};

/**
 * Runs an effect on a clock where a pause of five seconds or less takes a tenth of it, and the
 * clock then says that all of it went by. The node is a real one, and its answers take their time:
 * what is asked, and in which order, stays as it is. A time limit of five seconds or less is one of
 * those pauses: a test that has one says its own `longest`.
 */
export const hurry = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Clock.clockWith((real) => Effect.provideService(effect, Clock.Clock, ahead(real)));

/**
 * {@link hurry}, for every test of a suite: each has a clock of its own. `longest` is the longest
 * pause that is made short, in ms.
 */
export const hurried = (longest?: number) =>
  Layer.effect(Clock.Clock)(Clock.clockWith((real) => Effect.sync(() => ahead(real, longest))));
