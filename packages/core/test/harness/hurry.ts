/**
 * Clocks on which a pause is short. A test against a node cannot have the test clock, since a node
 * takes its time, and one that waits for a next look or a next block waits for real. On these, no
 * time limit is over while the node answers, nor because the machine stalls.
 */
import { Clock, Duration, Effect, Layer } from "effect";
import { TestClock } from "effect/testing";
import { Block } from "../../src/index.ts";
import { Asked } from "./asked.ts";

/** How many times quicker than in real time a pause goes by, while nobody asks the node anything. */
const SPEED = 10;

/** The longest pause that is made short, in ms. Longer ones are time limits: all of theirs is real. */
const LONGEST = 5_000;

/** A pause goes by in turns of the event loop, each of so many ms at most. */
const TURN = 5;

const quicker = (real: Clock.Clock, { still }: Asked): Clock.Clock => {
  /** How much further it is than the real one, in ms. */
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
      if (all > LONGEST) return real.sleep(duration);
      return Effect.suspend(() => {
        const end = real.currentTimeMillisUnsafe() + ahead + all;
        const rest = (gone: number): Effect.Effect<void> => {
          if (gone >= all) {
            // the clock is moved to the end of the pause: several at the same time end together
            ahead = Math.max(ahead, end - real.currentTimeMillisUnsafe());
            return Effect.void;
          }
          const turn = Math.max(1, Math.min(TURN, (all - gone) / SPEED));
          const before = still();
          return Effect.andThen(
            real.sleep(Duration.millis(turn)),
            // A turn that took longer counts as one: the machine had no time for the test, and a
            // time limit that goes quicker would be over before what it waits for has begun.
            Effect.suspend(() =>
              rest(gone + turn + Math.min(turn, still() - before) * (SPEED - 1)),
            ),
          );
        };
        return rest(0);
      });
    },
  };
};

/**
 * Runs an effect on a clock where a pause of five seconds or less takes a tenth of it while nobody
 * asks the node anything, and all of it while somebody does: that is the limit of an answer. The
 * clock then says that all of it went by. What is asked, and in which order, stays as it is.
 */
export const hurry = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.flatMap(Asked, (asked) =>
    Clock.clockWith((real) => Effect.provideService(effect, Clock.Clock, quicker(real, asked))),
  );

/** {@link hurry}, for every test of a suite: each has a clock of its own. */
export const hurried = Layer.effect(Clock.Clock)(
  Effect.flatMap(Asked, (asked) =>
    Clock.clockWith((real) => Effect.sync(() => quicker(real, asked))),
  ),
);

/**
 * Runs an effect on a clock that moves while nobody asks the node anything, to the end of the next
 * pause: minutes of patience go by at once, and no request takes too long. One that hangs in the
 * test, and never reached the node, takes all of its time at once too. A block is looked for every
 * twelve seconds of it.
 */
export const jump = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const { quiet } = yield* Asked;
    const clock = yield* TestClock.make();
    yield* clock.setTime(Date.now());
    const next = Effect.suspend(() => {
      const [first] = clock.stateUnsafe().sleeps;
      return first === undefined ? Effect.void : clock.setTime(first[0]);
    });
    return yield* Effect.raceFirst(
      effect.pipe(
        Effect.provideService(Block.Interval, "12 seconds"),
        Effect.provideService(Clock.Clock, clock),
      ),
      Effect.forever(Effect.andThen(quiet, next)),
    );
  }).pipe(Effect.scoped);
