import { assert, describe } from "@effect/vitest";
import { Effect, Layer, Result, Stream } from "effect";
import { TestClock } from "effect/testing";
import { Block, Transport, TransportError } from "../../src/index.ts";
import * as MockChain from "../harness/mockChain.ts";
import { it } from "../events/unit.ts";

const until = (condition: () => boolean) =>
  Effect.repeat(Effect.yieldNow, { until: () => condition() });

/** One second, and what follows from it. */
const second = Effect.andThen(
  TestClock.adjust("1 second"),
  Effect.forEach(Array.from({ length: 50 }), () => Effect.yieldNow, { discard: true }),
);

const over = (transport: Transport.Transport["Service"]) =>
  Effect.provide(
    Layer.merge(
      Layer.succeed(Transport.Transport)(transport),
      Layer.succeed(Block.Interval)("1 second"),
    ),
  );

/** What each run gave, in words. */
const noting = <A, E extends { readonly _tag: string } | string, R>(
  run: (head: Block.Head) => Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const seen: Array<A | string> = [];
    yield* Block.refresh(run).pipe(
      Stream.runForEach((result) =>
        Effect.sync(() =>
          seen.push(
            Result.match(result, {
              onSuccess: (value): A | string => value,
              onFailure: (error) => (typeof error === "string" ? error : error._tag),
            }),
          ),
        ),
      ),
      Effect.forkChild,
    );
    return seen;
  });

const height = (head: Block.Head) => Effect.succeed(Number(head.number));

describe("Block.refresh", () => {
  it.effect("runs at the latest block at once, then at each new one", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 5 });
      yield* Effect.gen(function* () {
        const seen = yield* noting(height);
        yield* until(() => seen.length === 1);
        node.mine();
        yield* second;
        // no block, no run
        yield* second;
        node.mine();
        yield* second;
        assert.deepStrictEqual(seen, [4, 5, 6]);
      }).pipe(over(node.transport));
    }),
  );

  it.effect("runs once at a time, and then at the newest of the blocks that came", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 5 });
      yield* Effect.gen(function* () {
        let running = 0;
        let most = 0;
        const seen = yield* noting((head) =>
          Effect.gen(function* () {
            most = Math.max(most, ++running);
            // the first run takes as long as a few blocks
            if (head.number === 4n) yield* Effect.sleep("4500 millis");
            running--;
            return Number(head.number);
          }),
        );
        yield* until(() => running === 1);
        for (const _ of [5, 6, 7, 8]) {
          node.mine();
          yield* second;
        }
        assert.deepStrictEqual(seen, []);
        yield* second;
        assert.deepStrictEqual(seen, [4, 8]);
        assert.strictEqual(most, 1);
      }).pipe(over(node.transport));
    }),
  );

  it.effect("gives the failure of a run, and runs again at the next block", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 5 });
      yield* Effect.gen(function* () {
        const seen = yield* noting((head) =>
          head.number === 5n ? Effect.fail("too late" as const) : height(head),
        );
        yield* until(() => seen.length === 1);
        node.mine();
        yield* second;
        node.mine();
        yield* second;
        assert.deepStrictEqual(seen, [4, "too late", 6]);
      }).pipe(over(node.transport));
    }),
  );

  it.effect("gives the failure of a node that is away, asks it less and less, and goes on", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 5 });
      let away = false;
      /** When it was asked while it was away, in seconds. */
      const asked: Array<number> = [];
      let now = 0;
      const down = new TransportError.TransportError({
        reason: { _tag: "Unreachable" },
        message: "The node is down",
      });
      const flaky = Transport.Transport.of({
        request: (method, params) =>
          Effect.suspend(() => {
            if (!away) return node.transport.request(method, params);
            asked.push(now);
            return Effect.fail(down);
          }),
      });
      const seconds = (count: number) =>
        Effect.forEach(
          Array.from({ length: count }),
          () =>
            Effect.andThen(
              Effect.sync(() => now++),
              second,
            ),
          { discard: true },
        );
      yield* Effect.gen(function* () {
        const seen = yield* noting(height);
        yield* until(() => seen.length === 1);
        away = true;
        yield* seconds(100);
        // after 1, 2, 4, 8 and 16 seconds, then every 30
        assert.deepStrictEqual(asked, [1, 2, 4, 8, 16, 32, 62, 92]);
        assert.deepStrictEqual(seen, [4, ...asked.map(() => "TransportError")]);
        away = false;
        node.mine(3);
        yield* seconds(30);
        // the latest block, and none of those before it
        assert.strictEqual(seen.at(-1), 7);
        // a node that came back is asked again soon when it goes
        away = true;
        asked.length = 0;
        now = 0;
        yield* seconds(4);
        assert.deepStrictEqual(asked, [1, 2, 4]);
      }).pipe(over(flaky));
    }),
  );

  it.effect("stops the blocks and the run with whoever reads it", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 5 });
      yield* Effect.gen(function* () {
        const [first] = yield* Block.refresh(height).pipe(Stream.take(1), Stream.runCollect);
        assert.deepStrictEqual(first, Result.succeed(4));
        const before = node.calls.length;
        yield* second;
        yield* second;
        assert.strictEqual(node.calls.length, before);
      }).pipe(over(node.transport));
    }),
  );
});
