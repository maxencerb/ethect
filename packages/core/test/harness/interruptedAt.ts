import { Clock, Deferred, Duration, Effect, Fiber, Scheduler } from "effect";

/**
 * Does something before operation number `step`, counted over all the fibers. It is given the fiber that
 * runs first.
 *
 * Each fiber gives its turn to the others after every operation, as it may on a busy machine. These
 * turns are microtasks, where Effect takes a turn of the event loop for each: to try every step takes
 * as many as the square of the steps.
 */
const before = (
  step: number,
  happens: (root: Fiber.Fiber<unknown, unknown>) => void,
): Scheduler.Scheduler => {
  let root: Fiber.Fiber<unknown, unknown> | undefined;
  let operations = 0;
  return {
    executionMode: "async",
    shouldYield: (fiber) => {
      root ??= fiber;
      if (operations++ === step) happens(root);
      return true;
    },
    makeDispatcher: () => ({ scheduleTask: queueMicrotask, flush: () => undefined }),
  };
};

/**
 * Runs an effect and interrupts it before its operation number `step`. Gives whether it was over by
 * then, so that no step is left to try. What the cut leaves running goes on beside what comes next.
 */
export const interruptedAt = <A, E, R>(effect: Effect.Effect<A, E, R>, step: number) =>
  Effect.suspend(() => {
    let isCut = false;
    const scheduler = before(step, (root) => {
      if (root.pollUnsafe() !== undefined) return;
      isCut = true;
      root.interruptUnsafe();
    });
    return effect.pipe(
      Effect.provideService(Scheduler.Scheduler, scheduler),
      Effect.forkChild,
      Effect.flatMap(Fiber.await),
      Effect.map(() => !isCut),
    );
  });

/**
 * Runs an effect whose `timeout` is an hour, which is over before operation number `step`. Gives what it
 * gave, and whether it was over by then.
 */
export const timedOutAt = <A, E, R>(effect: Effect.Effect<A, E, R>, step: number) =>
  Clock.clockWith((real) => {
    let isLate = false;
    const hour = Deferred.makeUnsafe<void>();
    const clock: Clock.Clock = Object.assign(Object.create(real), {
      sleep: (duration: Duration.Duration) =>
        Duration.toHours(duration) === 1 ? Deferred.await(hour) : real.sleep(duration),
    });
    const scheduler = before(step, () => {
      isLate = true;
      Deferred.doneUnsafe(hour, Effect.void);
    });
    return effect.pipe(
      Effect.result,
      Effect.provideService(Clock.Clock, clock),
      Effect.provideService(Scheduler.Scheduler, scheduler),
      Effect.forkChild,
      Effect.flatMap(Fiber.join),
      Effect.map((result) => ({ result, isOver: !isLate })),
    );
  });
