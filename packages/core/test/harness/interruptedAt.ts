import { Effect, Fiber, Scheduler } from "effect";

/**
 * Runs an effect and interrupts it before its operation number `step`, counted over all its fibers.
 * Gives whether it was over by then, so that no step is left to try.
 *
 * Each fiber gives its turn to the others after every operation, as it may on a busy machine. These
 * turns are microtasks, where Effect takes a turn of the event loop for each: to try every step takes
 * as many as the square of the steps. What the cut leaves running goes on beside what comes next.
 */
export const interruptedAt = <A, E, R>(effect: Effect.Effect<A, E, R>, step: number) =>
  Effect.suspend(() => {
    let root: Fiber.Fiber<unknown, unknown> | undefined;
    let operations = 0;
    let isCut = false;
    const scheduler: Scheduler.Scheduler = {
      executionMode: "async",
      shouldYield: (fiber) => {
        root ??= fiber;
        if (operations++ === step && root.pollUnsafe() === undefined) {
          isCut = true;
          root.interruptUnsafe();
        }
        return true;
      },
      makeDispatcher: () => ({ scheduleTask: queueMicrotask, flush: () => undefined }),
    };
    return effect.pipe(
      Effect.provideService(Scheduler.Scheduler, scheduler),
      Effect.forkChild,
      Effect.flatMap(Fiber.await),
      Effect.map(() => !isCut),
    );
  });
