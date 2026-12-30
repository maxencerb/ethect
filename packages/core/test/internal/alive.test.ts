import { assert, describe, it } from "@effect/vitest";
import { Clock, Duration, Effect, Exit, Fiber } from "effect";
import { type Alive, alive, stopped } from "../../src/internal/alive.ts";

// Who is there is never taken for stopped, however long the thread is busy, and whenever that is: a
// page that draws, a proof of a blob, a laptop that was closed. Its send would end with an
// interruption, and may be paid all the same.

/** The pauses are a fiftieth: a sign of life each 120 ms, and 140 ms to look for it. */
const pace = 0.02;
/** Longer than what is between the two. */
const BUSY = 60;

const busy = () => {
  const until = performance.now() + BUSY;
  while (performance.now() < until);
};

/** A clock at that pace, which tells each time it woke somebody, in the same turn of the thread. */
const pacing = (woke: () => void): Clock.Clock =>
  Object.create(Clock.Clock.defaultValue(), {
    sleep: {
      value: (pause: Duration.Duration) =>
        Effect.callback<void>((resume) => {
          const timer = setTimeout(
            () => {
              resume(Effect.void);
              woke();
            },
            Duration.toMillis(pause) * pace,
          );
          return Effect.sync(() => clearTimeout(timer));
        }),
    },
  }) as Clock.Clock;

/** Works for longer than two looks, and is looked at from `signs` signs of life on. */
const lookedAt = (signs: number) =>
  Effect.gen(function* () {
    let who: Alive | undefined;
    let looks = 0;
    const look = () => {
      if (who === undefined || who.beats < signs || looks++ > 0) return;
      Effect.runFork(
        stopped(() => [who!]).pipe(
          Effect.provideService(
            Clock.Clock,
            pacing(() => {}),
          ),
        ),
      );
      busy();
    };
    const work = Effect.promise(() => new Promise((done) => setTimeout(done, 500)));
    const working = yield* Effect.forkDetach(
      alive(work, (mine) => {
        who = mine;
      }).pipe(Effect.provideService(Clock.Clock, pacing(look))),
      { startImmediately: true },
    );
    look();
    const exit = yield* Fiber.await(working);
    assert.strictEqual(looks > 0, true);
    return exit;
  });

describe("who is there, on a thread that is busy", () => {
  it.live.each([
    ["as it begins", 0],
    ["as it says that it is there", 1],
  ] as const)("is not taken for stopped: %s", ([, signs]) =>
    Effect.gen(function* () {
      assert.isTrue(Exit.isSuccess(yield* lookedAt(signs)));
    }),
  );

  it.live("and who was stopped is", () =>
    Effect.gen(function* () {
      const clock = pacing(() => {});
      let who: Alive | undefined;
      const working = yield* alive(Effect.never, (mine) => {
        who = mine;
      }).pipe(
        // its timers never go off
        Effect.provideService(
          Clock.Clock,
          Object.create(clock, { sleep: { value: () => Effect.never } }) as Clock.Clock,
        ),
        Effect.forkDetach({ startImmediately: true }),
      );
      const isStopped = yield* stopped(() => [who!]).pipe(
        Effect.provideService(Clock.Clock, clock),
      );
      assert.isTrue(isStopped);
      assert.isTrue(Exit.hasInterrupts(yield* Fiber.await(working)));
    }),
  );
});
