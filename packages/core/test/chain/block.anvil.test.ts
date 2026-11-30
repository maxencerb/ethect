import { assert } from "@effect/vitest";
import { Effect, Option, Stream } from "effect";
import { Block } from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { everyTransport } from "../harness/anvil.ts";

// Over HTTP the blocks are polled: a test does not wait for the pace of a chain.
const quickly = Effect.provideService(Block.Interval, "20 millis");

const waitUntil = (condition: () => boolean) =>
  Effect.repeat(Effect.sleep("5 millis"), { until: () => condition() });

/** The block at a height, as a watcher gets it. */
const blockAt = (number: bigint | "latest") =>
  Effect.map(Eth.getBlockByNumber(number, false), (block) => ({
    number: block!.number!,
    hash: block!.hash!,
    parentHash: block!.parentHash,
    timestamp: block!.timestamp,
  }));

/**
 * Watches the blocks in a fiber of its own, and returns once the watcher is live: it has the
 * latest block, and a block mined from then on reaches it.
 */
const watching = Effect.gen(function* () {
  const heads: Array<Block.Head> = [];
  yield* Block.watch.pipe(
    Stream.runForEach((head) => Effect.sync(() => heads.push(head))),
    Effect.forkScoped,
  );
  /** Waits for the watcher to have the head of the chain. */
  const caughtUp = Effect.gen(function* () {
    const { hash } = yield* blockAt("latest");
    yield* waitUntil(() => heads.at(-1)?.hash === hash);
  });
  // A node pushes from when it took the subscription, which nothing says: blocks are mined
  // until one comes.
  yield* waitUntil(() => heads.length === 1);
  yield* Effect.repeat(Anvil.mine(), { until: () => heads.length > 1 });
  yield* caughtUp;
  return { heads, caughtUp };
});

/** Each block follows the one before it. */
const assertLinked = (heads: ReadonlyArray<Block.Head>) => {
  for (const [index, head] of heads.entries()) {
    if (index === 0) continue;
    assert.strictEqual(head.number, heads[index - 1]!.number + 1n);
    assert.strictEqual(head.parentHash, heads[index - 1]!.hash);
  }
};

everyTransport("Block.watch", (it) => {
  it.effect("gives the latest block at once", () =>
    Effect.gen(function* () {
      yield* Anvil.mine(2);
      // nothing is mined while it watches: the block it gives is the one that is there
      const head = yield* Stream.runHead(Block.watch);
      assert.deepStrictEqual(head, Option.some(yield* blockAt(2n)));
    }).pipe(quickly),
  );

  it.effect("gives each new block: three mined are three heads, in order", () =>
    Effect.gen(function* () {
      const { heads, caughtUp } = yield* watching;
      const before = heads.length;
      const from = heads.at(-1)!.number;
      yield* Anvil.mine(3);
      yield* caughtUp;
      assert.deepStrictEqual(
        heads.slice(before),
        yield* Effect.all([blockAt(from + 1n), blockAt(from + 2n), blockAt(from + 3n)]),
      );
      // and none was skipped or given twice since the first one
      assertLinked(heads);
    }).pipe(quickly),
  );

  it.effect("shows a reorg: the new blocks from the fork, the first on the common ancestor", () =>
    Effect.gen(function* () {
      const { heads, caughtUp } = yield* watching;
      yield* Anvil.mine(3);
      yield* caughtUp;
      const before = [...heads];
      const ancestor = before.at(-3)!;
      // The last two blocks are replaced: the first of the new ones holds a transfer, or it
      // would be the block it replaces. A node may push nothing for a reorg: the block mined
      // next shows it to whoever watches.
      const [from, to] = yield* Eth.accounts();
      yield* Anvil.reorg(2, [[{ from: from!, to: to!, value: 1n }, 0]]);
      yield* Anvil.mine();
      yield* caughtUp;

      const fresh = heads.slice(before.length);
      assert.deepStrictEqual(
        fresh.map((head) => head.number),
        [ancestor.number + 1n, ancestor.number + 2n, ancestor.number + 3n],
      );
      // the first new block is at a height that was seen, on the block the two chains share
      assert.strictEqual(fresh[0]!.parentHash, ancestor.hash);
      assert.notStrictEqual(fresh[0]!.hash, before.at(-2)!.hash);
      assertLinked([ancestor, ...fresh]);
      assert.deepStrictEqual(fresh.at(-1), yield* blockAt("latest"));
    }).pipe(quickly),
  );

  it.effect("is shared: two who watch see the same blocks", () =>
    Effect.gen(function* () {
      const first = yield* watching;
      const second = yield* watching;
      yield* Anvil.mine(2);
      yield* Effect.all([first.caughtUp, second.caughtUp]);
      assert.deepStrictEqual(second.heads.slice(-2), first.heads.slice(-2));
      assertLinked(first.heads);
      assertLinked(second.heads);
    }).pipe(quickly),
  );
});
