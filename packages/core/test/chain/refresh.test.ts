import { assert, describe } from "@effect/vitest";
import { Effect, Fiber, Layer, Result, Stream } from "effect";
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

  it.effect("asks a node that is polled for its latest block, and for none in between", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 5 });
      yield* Effect.gen(function* () {
        const seen = yield* noting(height);
        yield* until(() => seen.length === 1);
        for (let poll = 0; poll < 5; poll++) {
          node.mine(4);
          yield* second;
        }
        // one that goes back a little, and comes to another block
        node.reorg(3, 4);
        yield* second;
        assert.deepStrictEqual(seen, [4, 8, 12, 16, 20, 24, 25]);
        assert.isTrue(
          node.calls.every(
            ([method, block]) => method === "eth_getBlockByNumber" && block === "latest",
          ),
        );
        assert.strictEqual(node.calls.length, 7);
        // nor for a second one, which runs at the last block given
        const other = yield* noting(height);
        yield* until(() => other.length === 1);
        node.mine(4);
        yield* second;
        assert.deepStrictEqual(other, [25, 29]);
        assert.strictEqual(node.calls.length, 8);
      }).pipe(over(node.transport));
    }),
  );

  it.effect("is one poller with `watch`, which is given every block, whoever came first", () =>
    Effect.gen(function* () {
      for (const first of ["refresh", "watch"]) {
        const node = MockChain.make({ length: 5 });
        yield* Effect.gen(function* () {
          const every: Array<number> = [];
          const watch = Block.watch.pipe(
            Stream.runForEach((head) => Effect.sync(() => every.push(Number(head.number)))),
            Effect.forkChild,
          );
          if (first === "watch") {
            yield* watch;
            yield* until(() => every.length === 1);
          }
          const seen = yield* noting(height);
          yield* until(() => seen.length === 1);
          if (first === "refresh") {
            node.mine(3);
            yield* second;
            assert.deepStrictEqual(seen, [4, 7]);
            const watching = yield* watch;
            yield* until(() => every.length === 1);
            node.mine(3);
            yield* second;
            assert.deepStrictEqual(every, [7, 8, 9, 10]);
            // once nobody wants every block, none is asked for
            yield* Fiber.interrupt(watching);
            const asked = node.calls.length;
            node.mine(3);
            yield* second;
            assert.strictEqual(seen.at(-1), 13);
            assert.strictEqual(node.calls.length, asked + 1);
          } else {
            node.mine(3);
            yield* second;
            assert.deepStrictEqual(every, [4, 5, 6, 7]);
            assert.strictEqual(seen.at(-1), 7);
          }
          const polls = node.count("eth_getBlockByNumber", "latest");
          assert.strictEqual(polls, first === "refresh" ? 4 : 2);
        }).pipe(over(node.transport));
      }
    }),
  );

  it.effect("runs at no older block, from a node that is a moment behind the last one asked", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 5 });
      let late = false;
      const transport = {
        request: (method: string, params: ReadonlyArray<unknown>) =>
          late && params[0] === "latest"
            ? Effect.succeed(node.wireAt(7))
            : node.transport.request(method, params),
      } as Transport.Transport["Service"];
      yield* Effect.gen(function* () {
        const seen = yield* noting(height);
        yield* until(() => seen.length === 1);
        node.mine(6);
        yield* second;
        late = true;
        yield* second;
        late = false;
        yield* second;
        node.mine();
        yield* second;
        assert.deepStrictEqual(seen, [4, 10, 11]);
      }).pipe(over(transport));
    }),
  );

  it.effect("follows a chain that was set back, as a local node is", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 50 });
      yield* Effect.gen(function* () {
        const seen = yield* noting(height);
        yield* until(() => seen.length === 1);
        node.reorg(20, 5);
        yield* second;
        assert.strictEqual(seen.at(-1), 34);
      }).pipe(over(node.transport));
    }),
  );

  it.effect("is paced by the time between the blocks, also of those it leaves out", () =>
    Effect.gen(function* () {
      // a block a second, and eight of them at each poll
      const node = MockChain.make({ length: 5, blockTime: 1 });
      yield* Effect.gen(function* () {
        const seen = yield* noting(height);
        yield* until(() => seen.length === 1);
        const asked = () => node.count("eth_getBlockByNumber", "latest");
        node.mine(8);
        yield* TestClock.adjust("500 millis");
        yield* until(() => asked() === 2);
        node.mine(8);
        yield* TestClock.adjust("499 millis");
        assert.strictEqual(asked(), 2);
        yield* TestClock.adjust("1 millis");
        yield* until(() => asked() === 3);
      }).pipe(Effect.provideService(Transport.Transport, node.transport));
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
