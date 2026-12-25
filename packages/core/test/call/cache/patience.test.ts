import { assert, describe, it } from "@effect/vitest";
import { Effect, Exit, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { Abi, Call, Fn, Transport, TransportError } from "../../../src/index.ts";
import { register } from "../../../src/internal/chain.ts";
import { within } from "../../../src/transport/timeout.ts";
import { chain, multicall3 } from "../../harness/chains.ts";
import { callsOf } from "../aggregates.ts";
import * as FakeNode from "../fakeNode.ts";
import { TOKEN } from "../reads.ts";

/** A function that returns its argument, kept for a minute. */
const echo = Fn.view<[value: bigint]>()("echo", {
  inputs: [Abi.uint256],
  outputs: Abi.uint256,
  cache: { timeToLive: "1 minute" },
});

/** A node that takes 300 ms, and gives each request the time of whoever made it. */
const slow = () =>
  FakeNode.make({
    before: (method) => within({ name: "The node" }, method, Effect.sleep("300 millis")),
  });

const read = (node: ReturnType<typeof slow>) => echo(7n).at(TOKEN).pipe(node.provide);

const hurried = Effect.provideService(Transport.Timeout, "50 millis");

describe("a cached read that several wait for", () => {
  it.effect("keeps the time limit of each: the first one's ends the first one alone", () =>
    Effect.gen(function* () {
      const node = slow();
      const caching = Call.caching({});
      const first = yield* Effect.forkChild(read(node).pipe(hurried, Effect.provide(caching)));
      yield* TestClock.adjust("10 millis");
      const second = yield* Effect.forkChild(read(node).pipe(Effect.provide(caching)));
      const third = yield* Effect.forkChild(read(node).pipe(Effect.provide(caching)));
      yield* TestClock.adjust("1 second");
      const failed = yield* Effect.flip(Fiber.join(first));
      assert.strictEqual(failed._tag === "TransportError" && failed.reason._tag, "Timeout");
      assert.strictEqual(yield* Fiber.join(second), 7n);
      assert.strictEqual(yield* Fiber.join(third), 7n);
      // the two others asked again once, together
      assert.lengthOf(callsOf(node), 1 + 1);
    }),
  );

  it.effect("fails for all who gave the same time at once, after one request", () =>
    Effect.gen(function* () {
      const node = slow();
      const caching = Call.caching({});
      const readers = yield* Effect.forEach([1, 2, 3, 4], () =>
        Effect.forkChild(read(node).pipe(hurried, Effect.provide(caching))),
      );
      yield* TestClock.adjust("60 millis");
      for (const reader of readers) assert.isTrue(Exit.isFailure(yield* Fiber.await(reader)));
      assert.lengthOf(callsOf(node), 1);
    }),
  );

  it.effect("a node that failed fails its own readers: one of another node asks that one", () =>
    Effect.gen(function* () {
      const down = FakeNode.make({
        before: () =>
          Effect.andThen(
            Effect.sleep("300 millis"),
            Effect.fail(
              new TransportError.TransportError({
                message: "the node was not reached",
                reason: { _tag: "Unreachable" },
              }),
            ),
          ),
      });
      const well = FakeNode.make();
      // two nodes of one chain: one memory
      register(down.transport, chain(10, { contracts: multicall3(0n) }));
      register(well.transport, chain(10, { contracts: multicall3(0n) }));
      const caching = Call.caching({});
      const first = yield* Effect.forkChild(read(down).pipe(Effect.provide(caching)));
      yield* TestClock.adjust("10 millis");
      const beside = yield* Effect.forkChild(read(down).pipe(Effect.provide(caching)));
      const other = yield* Effect.forkChild(read(well).pipe(Effect.provide(caching)));
      yield* TestClock.adjust("300 millis");
      assert.strictEqual((yield* Effect.flip(Fiber.join(first)))._tag, "TransportError");
      assert.strictEqual((yield* Effect.flip(Fiber.join(beside)))._tag, "TransportError");
      assert.strictEqual(yield* Fiber.join(other), 7n);
      assert.lengthOf(callsOf(down), 1);
      assert.lengthOf(callsOf(well), 1);
    }),
  );

  it.effect("goes on for the others when the first one is interrupted", () =>
    Effect.gen(function* () {
      const node = slow();
      const caching = Call.caching({});
      const first = yield* Effect.forkChild(read(node).pipe(Effect.provide(caching)));
      yield* TestClock.adjust("10 millis");
      const second = yield* Effect.forkChild(read(node).pipe(Effect.provide(caching)));
      yield* TestClock.adjust("10 millis");
      yield* Fiber.interrupt(first);
      yield* TestClock.adjust("300 millis");
      assert.strictEqual(yield* Fiber.join(second), 7n);
      assert.lengthOf(callsOf(node), 1);
    }),
  );
});
