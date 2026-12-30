/**
 * How a test waits for something. What is in memory needs turns, and no time; what a node or a
 * browser does needs both. No wait here has an end of its own: the time limit of the test is one.
 *
 * A block that is mined is waited for with `chain.ts`.
 */
import { Effect } from "effect";
import type { TestWallet } from "../../src/testing.ts";

/** Lets the other fibers run until something holds, when all of it is in memory. */
export const until = (condition: () => boolean) =>
  Effect.repeat(Effect.yieldNow, { until: () => condition() });

/** Waits until something holds that a real node or server brings about, however slow the machine is. */
export const eventually = (condition: () => boolean) =>
  Effect.repeat(Effect.sleep("5 millis"), { until: () => condition() });

/**
 * Lets the other fibers run until those that wait for nothing are done: for what must not happen.
 * It asks no clock, as `Effect.repeat` does between two times: a test may have one that stands still.
 */
export const settled = Effect.forEach(Array.from({ length: 50 }), () => Effect.yieldNow, {
  discard: true,
});

/** The same for what goes through a promise, a message or a stream of the platform. */
export const turn = Effect.promise(
  () => new Promise<void>((resolve) => setImmediate(resolve)),
).pipe(Effect.repeat({ times: 20 }));

/** Waits until a wallet was asked for a method, and gives all that it was asked. */
export const asked = (wallet: Pick<TestWallet.TestWallet, "requests">, method: string) =>
  Effect.repeat(Effect.andThen(Effect.sleep(1), wallet.requests), {
    until: (requests) => requests.some((request) => request.method === method),
  });
