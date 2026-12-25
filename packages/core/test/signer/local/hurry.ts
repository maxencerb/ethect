import { Clock, Duration, Effect } from "effect";

/** The longest pause that is made short. Longer ones are time limits: a node has all of theirs. */
const SHORT = 5_000;

/**
 * Runs an effect on a clock where a pause of five seconds or less takes a tenth of it, and the
 * clock then says that all of it went by. The node is a real one, and its answers take their time:
 * what is asked, and in which order, stays as it is.
 */
export const hurry = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Clock.clockWith((real) => {
    let ahead = 0;
    const millis = () => real.currentTimeMillisUnsafe() + Math.round(ahead);
    const nanos = () => BigInt(Math.round(ahead)) * 1_000_000n;
    return Effect.provideService(effect, Clock.Clock, {
      currentTimeMillisUnsafe: millis,
      currentTimeMillis: Effect.sync(millis),
      currentTimeNanosUnsafe: () => real.currentTimeNanosUnsafe() + nanos(),
      currentTimeNanos: Effect.sync(() => real.currentTimeNanosUnsafe() + nanos()),
      monotonicTimeNanosUnsafe: () => real.monotonicTimeNanosUnsafe() + nanos(),
      monotonicTimeNanos: Effect.sync(() => real.monotonicTimeNanosUnsafe() + nanos()),
      sleep: (duration) => {
        const all = Duration.toMillis(duration);
        if (all > SHORT) return real.sleep(duration);
        return Effect.tap(real.sleep(Duration.millis(all / 10)), () =>
          Effect.sync(() => {
            ahead += (all * 9) / 10;
          }),
        );
      },
    });
  });
