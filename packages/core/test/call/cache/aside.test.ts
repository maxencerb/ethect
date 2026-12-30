import { assert, describe, it } from "@effect/vitest";
import { Cache, Clock, Effect, Exit, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { Abi, Call, Fn, type Transport, TransportError } from "../../../src/index.ts";
import { register } from "../../../src/internal/chain.ts";
import { chain, multicall3 } from "../../harness/chains.ts";
import { dated } from "../../harness/dateSet.ts";
import { callsOf } from "../aggregates.ts";
import * as FakeNode from "../fakeNode.ts";
import { TOKEN } from "../reads.ts";

/** A read kept for a minute: of `price`, a function of its own each time. */
const priceOf = () =>
  Fn.view("price", {
    outputs: Abi.uint256,
    cache: { timeToLive: "1 minute" },
  })().at(TOKEN);

const ofChain = chain(10, { contracts: multicall3(0n) });

/** A node of chain 10 with a transport of its own, which says `price` after `before`. */
const nodeOf = (
  price: bigint,
  before: Effect.Effect<void, TransportError.TransportError> = Effect.void,
) => {
  const node = FakeNode.make({ contract: () => FakeNode.word(price), before: () => before });
  register(node.transport, ofChain);
  return node;
};

type Node = ReturnType<typeof nodeOf>;

const silent = Effect.andThen(
  Effect.sleep("1 second"),
  Effect.fail(
    new TransportError.TransportError({
      message: "the node did not answer",
      reason: { _tag: "Timeout" },
    }),
  ),
);

describe("the same read at once, over transports of one chain", () => {
  /** One memory for the readers of a test, and how each reads. */
  const memory = () => {
    const caching = Call.caching({});
    const price = priceOf();
    const through =
      (node: Node) =>
      <A, E>(effect: Effect.Effect<A, E, Transport.Transport | Call.Reader>) =>
        effect.pipe(node.provide, Effect.provide(caching));
    return { price, through, read: (node: Node) => through(node)(price) };
  };

  it.effect("no reader waits for the node of another: ten that are silent end together", () =>
    Effect.gen(function* () {
      const { read } = memory();
      const nodes = Array.from({ length: 10 }, () => nodeOf(1n, silent));
      const ended = yield* Effect.forkChild(
        Effect.forEach(
          nodes,
          (node) => Effect.andThen(Effect.exit(read(node)), Clock.currentTimeMillis),
          { concurrency: "unbounded" },
        ),
      );
      yield* TestClock.adjust("20 seconds");
      assert.deepStrictEqual(
        yield* Fiber.join(ended),
        nodes.map(() => 1000),
      );
      for (const node of nodes) assert.lengthOf(callsOf(node), 1);
    }),
  );

  it.effect("each transport asks once, for all its readers, and what one answers is kept", () =>
    Effect.gen(function* () {
      const { read } = memory();
      const [hung, slow, other] = [
        nodeOf(1n, Effect.never),
        nodeOf(2n, Effect.sleep("1 second")),
        nodeOf(3n),
      ];
      yield* Effect.forkChild(read(hung));
      yield* Effect.yieldNow;
      const readers = yield* Effect.forEach([1, 2, 3], () => Effect.forkChild(read(slow)));
      yield* TestClock.adjust("1 second");
      for (const reader of readers) assert.strictEqual(yield* Fiber.join(reader), 2n);
      assert.lengthOf(callsOf(slow), 1);
      // kept for every transport, though the first read is on its way for ever
      assert.strictEqual(yield* read(other), 2n);
      assert.lengthOf(callsOf(other), 0);
      yield* TestClock.adjust("1 minute");
      assert.strictEqual(yield* read(other), 3n);
    }),
  );

  it.effect("a read whose reader was cut keeps no later one waiting, on the same transport", () =>
    Effect.gen(function* () {
      const { read } = memory();
      // what a request of a server asked is stopped with it, and never ends
      let isCut = true;
      const node = nodeOf(
        4n,
        Effect.suspend(() => (isCut ? Effect.never : Effect.void)),
      );
      yield* Effect.forkChild(read(node), { startImmediately: true });
      yield* TestClock.adjust("4 seconds");
      isCut = false;
      const early = yield* Effect.forkChild(read(node), { startImmediately: true });
      yield* TestClock.adjust("1 second");
      assert.isUndefined(early.pollUnsafe());
      assert.lengthOf(callsOf(node), 1);
      assert.strictEqual(yield* read(node), 4n);
      assert.lengthOf(callsOf(node), 2);
      // and is kept, as any other
      assert.strictEqual(yield* read(node), 4n);
      assert.lengthOf(callsOf(node), 2);
    }),
  );

  /** A node whose first answer never comes, as one asked by a request of a server that was cut. */
  const cutOnce = (price: bigint) => {
    let asked = 0;
    return nodeOf(
      price,
      Effect.suspend(() => (asked++ === 0 ? Effect.never : Effect.void)),
    );
  };

  it.effect("nor on a transport asked aside, while the read of another one never ends", () =>
    Effect.gen(function* () {
      const { read } = memory();
      const node = cutOnce(4n);
      yield* Effect.forkChild(read(nodeOf(1n, Effect.never)), { startImmediately: true });
      yield* Effect.forkChild(read(node), { startImmediately: true });
      yield* TestClock.adjust("5 seconds");
      const next = yield* Effect.forkChild(read(node), { startImmediately: true });
      yield* TestClock.adjust("1 millis");
      assert.deepStrictEqual(next.pollUnsafe(), Exit.succeed(4n));
      assert.lengthOf(callsOf(node), 2);
    }),
  );

  it.effect("nor on a machine whose date was set back meanwhile", () =>
    Effect.gen(function* () {
      const { read } = memory();
      const node = cutOnce(4n);
      yield* Effect.forkChild(read(node), { startImmediately: true });
      yield* TestClock.adjust("5 seconds");
      const next = yield* Effect.forkChild(dated(-3_600_000)(read(node)), {
        startImmediately: true,
      });
      yield* TestClock.adjust("1 millis");
      assert.deepStrictEqual(next.pollUnsafe(), Exit.succeed(4n));
      assert.lengthOf(callsOf(node), 2);
    }),
  );

  /** A read of `aside` on its way while another transport's is, then `between`, then both end. */
  const crossed = (
    between: (
      tools: ReturnType<typeof memory>,
    ) => Effect.Effect<unknown, unknown, Transport.Transport>,
  ) =>
    Effect.gen(function* () {
      const tools = memory();
      const first = nodeOf(1n, Effect.sleep("3 seconds"));
      const aside = nodeOf(2n, Effect.sleep("2 seconds"));
      const reads = [yield* Effect.forkChild(tools.read(first))];
      yield* TestClock.adjust("1 millis");
      reads.push(yield* Effect.forkChild(tools.read(aside)));
      yield* TestClock.adjust("1 second");
      yield* tools.through(first)(between(tools));
      yield* TestClock.adjust("5 seconds");
      // each reader has what its own node said
      assert.deepStrictEqual(yield* Effect.forEach(reads, Fiber.join), [1n, 2n]);
      return yield* tools.read(nodeOf(9n));
    });

  it.effect("the answer of the read that began last is the one kept", () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* crossed(() => Effect.void), 2n);
    }),
  );

  it.effect("a fresh read made after it holds, whichever ends last", () =>
    Effect.gen(function* () {
      const now = nodeOf(5n);
      assert.strictEqual(
        yield* crossed(({ price, through }) => through(now)(Call.fresh(price))),
        5n,
      );
    }),
  );

  it.effect("none is kept once the program invalidated the key, or set it", () =>
    Effect.gen(function* () {
      const keyed = (
        use: (cache: Cache.Cache<string, bigint, any, any>, key: string) => Effect.Effect<void>,
      ) =>
        crossed(({ price }) =>
          Effect.gen(function* () {
            yield* use(yield* Call.cacheOf(price.data.fn), yield* Call.cacheKey(price));
          }),
        );
      assert.strictEqual(yield* keyed((cache, key) => Cache.invalidate(cache, key)), 9n);
      assert.strictEqual(yield* keyed((cache, key) => Cache.set(cache, key, 7n)), 7n);
    }),
  );

  it.effect("a transport that dies kills its own readers alone", () =>
    Effect.gen(function* () {
      const { read } = memory();
      const broken = nodeOf(1n, Effect.andThen(Effect.sleep("1 second"), Effect.die("a bug")));
      const first = yield* Effect.forkChild(read(broken));
      yield* TestClock.adjust("1 millis");
      const second = yield* Effect.forkChild(read(nodeOf(2n, Effect.sleep("2 seconds"))));
      yield* TestClock.adjust("3 seconds");
      assert.isTrue(Exit.isFailure(yield* Fiber.await(first)));
      assert.strictEqual(yield* Fiber.join(second), 2n);
    }),
  );
});
