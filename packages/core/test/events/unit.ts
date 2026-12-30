import { it as test } from "@effect/vitest";
import { Effect, Fiber, Layer, Scheduler, type Scope, Stream } from "effect";
import { TestClock } from "effect/testing";
import { Block, Transport } from "../../src/index.ts";
import type * as MockNode from "./mockNode.ts";

/** Lets the other fibers run until `condition` holds. Everything here is in memory. */
export const until = (condition: () => boolean) =>
  Effect.repeat(Effect.yieldNow, { until: () => condition() });

/** Runs a stream in a fiber of its own, and notes what it gives. */
export const noting = <A, E, R>(stream: Stream.Stream<A, E, R>) =>
  Effect.gen(function* () {
    const seen: Array<A> = [];
    const fiber = yield* stream.pipe(
      Stream.runForEach((item) => Effect.sync(() => seen.push(item))),
      Effect.forkChild,
    );
    return {
      seen,
      /** Waits for the stream to have given as many. */
      has: (count: number) => until(() => seen.length >= count),
      stop: Fiber.interrupt(fiber),
      fiber,
    };
  });

/** Runs over a mock node that cannot push, asked for its latest block every second. */
export const over = (node: MockNode.MockNode) =>
  Effect.provide(
    Layer.merge(
      Layer.succeed(Transport.Transport)(node.transport),
      Layer.succeed(Block.Interval)("1 second"),
    ),
  );

/** {@link over} a mock node, whose answers to one method the test rewrites. */
export const answering = (
  node: MockNode.MockNode,
  asked: string,
  rewrite: (logs: ReadonlyArray<object>, params: ReadonlyArray<any>) => ReadonlyArray<object>,
) =>
  over({
    ...node,
    transport: Transport.Transport.of({
      request: (method, params) =>
        Effect.map(node.transport.request(method, params), (answer) =>
          method === asked
            ? rewrite(answer as ReadonlyArray<object>, params as ReadonlyArray<any>)
            : answer,
        ),
    }),
  });

/**
 * The time of one poll: the node is asked for its latest block, and the fibers run until what
 * follows from it is done.
 */
export const poll = Effect.andThen(
  TestClock.adjust("1 second"),
  Effect.forEach(Array.from({ length: 50 }), () => Effect.yieldNow, { discard: true }),
);

/** How many turns are taken before the event loop gets one. */
const between = 2_000;
let turns = 0;
/** What waits for the turn of the event loop, in order. None when it has no turn. */
let held: Array<() => void> | undefined;

const inMicrotasks = new Scheduler.MixedScheduler("async", (run) => {
  let isLeft = false;
  const turn = () => {
    if (!isLeft) run();
  };
  // The time limit of a test needs the event loop: without a turn, a loop that never ends would hold
  // the whole run, and no test would be named. All wait for it, so that none goes before another.
  if (held !== undefined) held.push(turn);
  else if (++turns % between !== 0) queueMicrotask(turn);
  else {
    held = [turn];
    setImmediate(() => {
      const waited = held!;
      held = undefined;
      waited.forEach(queueMicrotask);
    });
  }
  return () => {
    isLeft = true;
  };
});

/**
 * Runs with a test clock of its own, and with fibers that take turns without the event loop, but
 * for one turn in {@link between}.
 * Nothing here waits for anything outside, and a turn of the loop is most of the time of a test
 * that watches a chain for a hundred blocks.
 */
export const inMemory = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.provide(TestClock.layer()),
    Effect.provideService(Scheduler.Scheduler, inMicrotasks),
  );

/** `it.effect` over a node in memory: {@link inMemory}. */
export const it = {
  effect: Object.assign(
    <A, E>(name: string, run: () => Effect.Effect<A, E, Scope.Scope>) =>
      test.effect(name, () => inMemory(run())),
    {
      each:
        <Case>(cases: ReadonlyArray<Case>) =>
        <A, E>(name: string, run: (each: Case) => Effect.Effect<A, E, Scope.Scope>) =>
          test.effect.each(cases)(name, (each) => inMemory(run(each))),
    },
  ),
};
