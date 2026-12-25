import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { type Block, Transport, TransportError } from "../../src/index.ts";
import { advance, type Chain } from "../../src/chain/follow.ts";
import * as MockChain from "../harness/mockChain.ts";

/** The blocks `from` to `to` of a node's chain, as a watcher that saw them all remembers them. */
const seen = (node: MockChain.MockChain, from: number, to: number): Chain =>
  Array.from({ length: to - from + 1 }, (_, index) => node.at(from + index));

const numbers = (heads: ReadonlyArray<Block.Head>) => heads.map((head) => Number(head.number));

/** Each block follows the one before it, and the first follows `ancestor`. */
const assertFollows = (heads: ReadonlyArray<Block.Head>, ancestor: Block.Head) => {
  heads.reduce((before, head) => {
    assert.strictEqual(head.parentHash, before.hash);
    return head;
  }, ancestor);
};

/** Steps towards the head of the node until it is reached, as `Block.watch` does. */
const upToHead = (node: MockChain.MockChain, chain: Chain) =>
  Effect.gen(function* () {
    const steps: Array<ReadonlyArray<Block.Head>> = [];
    let now = chain;
    for (;;) {
      const [next, fresh] = yield* advance(now, node.at());
      now = next;
      if (fresh.length === 0) return { chain: now, steps };
      steps.push(fresh);
    }
  }).pipe(Effect.provideService(Transport.Transport, node.transport));

describe("bringing the blocks seen up to a new head", () => {
  it.effect("the first head is the one block, and nothing is asked", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 8 });
      const { chain, steps } = yield* upToHead(node, []);
      assert.deepStrictEqual(steps, [[node.at(7)]]);
      assert.deepStrictEqual(chain, [node.at(7)]);
      assert.deepStrictEqual(node.calls, []);
    }),
  );

  it.effect("a head that follows the last block seen is the one new block", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 4 });
      const { chain, steps } = yield* upToHead(node, seen(node, 0, 2));
      assert.deepStrictEqual(steps, [[node.at(3)]]);
      assert.deepStrictEqual(chain, seen(node, 0, 3));
      assert.deepStrictEqual(node.calls, []);
    }),
  );

  it.effect("a head that was seen is nothing new", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 4 });
      const { chain, steps } = yield* upToHead(node, seen(node, 0, 3));
      assert.deepStrictEqual(steps, []);
      assert.deepStrictEqual(chain, seen(node, 0, 3));
    }),
  );

  it.effect("the blocks before a head further ahead are read by number, and come in order", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 6 });
      const { chain, steps } = yield* upToHead(node, seen(node, 0, 2));
      assert.deepStrictEqual(steps, [seen(node, 3, 5)]);
      assert.deepStrictEqual(chain, seen(node, 0, 5));
      assert.deepStrictEqual(node.calls, [
        ["eth_getBlockByNumber", "0x3", false],
        ["eth_getBlockByNumber", "0x4", false],
      ]);
    }),
  );

  it.effect("a head far ahead is reached a stretch of blocks at a time", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 41 });
      const { chain, steps } = yield* upToHead(node, seen(node, 0, 0));
      assert.deepStrictEqual(
        steps.map((step) => step.length),
        [16, 16, 8],
      );
      assert.deepStrictEqual(numbers(steps.flat()), numbers(seen(node, 1, 40)));
      assertFollows(steps.flat(), node.at(0));
      assert.deepStrictEqual(chain, seen(node, 0, 40));
      // every block is asked for once: none by hash, since each is the parent of the next
      assert.strictEqual(node.count("eth_getBlockByNumber"), 39);
      assert.strictEqual(node.count("eth_getBlockByHash"), 0);
    }),
  );

  it.effect("after a reorg, the new blocks come from the common ancestor", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 13 });
      const before = seen(node, 0, 12);
      node.reorg(2, 3);
      const { chain, steps } = yield* upToHead(node, before);
      // 11 and 12 again, on the new fork, then 13
      assert.deepStrictEqual(steps, [seen(node, 11, 13)]);
      assert.strictEqual(steps[0]![0]!.parentHash, before[10]!.hash);
      assert.notStrictEqual(steps[0]![0]!.hash, before[11]!.hash);
      assert.deepStrictEqual(chain, seen(node, 0, 13));
      // the parents of the head are asked for by hash, back to a block that was seen
      assert.deepStrictEqual(node.calls, [
        ["eth_getBlockByHash", MockChain.hashOf(12, 1), false],
        ["eth_getBlockByHash", MockChain.hashOf(11, 1), false],
      ]);
    }),
  );

  it.effect("after a reorg with the head further ahead, both are made up for", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 13 });
      const before = seen(node, 0, 12);
      node.reorg(2, 5);
      const { chain, steps } = yield* upToHead(node, before);
      assert.deepStrictEqual(steps, [seen(node, 11, 15)]);
      assertFollows(steps.flat(), before[10]!);
      assert.deepStrictEqual(chain, seen(node, 0, 15));
      // 13 and 14 were read by number, as the blocks in between: only 12 and 11 are asked by hash
      assert.strictEqual(node.count("eth_getBlockByNumber"), 2);
      assert.strictEqual(node.count("eth_getBlockByHash"), 2);
    }),
  );

  it.effect("a reorg to a shorter chain gives its head, at a height that was seen", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 13 });
      const before = seen(node, 0, 12);
      node.reorg(2, 1);
      const { chain, steps } = yield* upToHead(node, before);
      assert.deepStrictEqual(numbers(steps.flat()), [11]);
      assert.strictEqual(steps[0]![0]!.parentHash, before[10]!.hash);
      assert.deepStrictEqual(chain, seen(node, 0, 11));
      assert.deepStrictEqual(node.calls, []);
    }),
  );

  it.effect("a head that went back to a block seen is nothing new, and its child follows it", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 13 });
      const before = seen(node, 0, 12);
      // the last block is taken back, as `anvil_rollback` does
      node.reorg(1, 0);
      const back = yield* upToHead(node, before);
      assert.deepStrictEqual(back.steps, []);
      node.mine();
      const { chain, steps } = yield* upToHead(node, back.chain);
      assert.deepStrictEqual(numbers(steps.flat()), [12]);
      assert.strictEqual(steps[0]![0]!.parentHash, before[11]!.hash);
      assert.deepStrictEqual(chain, seen(node, 0, 12));
    }),
  );

  it.effect("a reorg deeper than what was seen starts over, without asking further back", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 13 });
      // a watcher that has only seen the last two blocks
      const before = seen(node, 11, 12);
      node.reorg(3);
      const { chain, steps } = yield* upToHead(node, before);
      // the parent of the new head is at the height of the oldest block seen, and is not it:
      // where the chains parted is further back than anything remembered
      assert.deepStrictEqual(steps, [[node.at(12)]]);
      assert.notInclude([before[0]!.hash, before[1]!.hash], steps[0]![0]!.parentHash);
      assert.deepStrictEqual(chain, [node.at(12)]);
      assert.deepStrictEqual(node.calls, []);
    }),
  );

  /** A node that does not have some blocks yet, for as many requests: one behind the one of the head. */
  const without = (
    node: MockChain.MockChain,
    blocks: ReadonlyArray<number>,
    requests = Number.POSITIVE_INFINITY,
  ) => {
    const names = new Set<unknown>(
      blocks.flatMap((block) => [`0x${block.toString(16)}`, node.at(block).hash]),
    );
    let left = requests;
    return Transport.Transport.of({
      request: (method, params) =>
        names.has((params as ReadonlyArray<unknown>)[0]) && left-- > 0
          ? Effect.succeed(null)
          : node.transport.request(method, params),
    });
  };

  it.effect("a parent that the node does not have yet is asked for again: no block is missed", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 8 });
      const step = yield* advance(seen(node, 0, 4), node.at(7)).pipe(
        Effect.provideService(Transport.Transport, without(node, [5, 6], 5)),
        Effect.forkChild,
      );
      yield* TestClock.adjust("2 seconds");
      const [chain, fresh] = yield* Fiber.join(step);
      assert.deepStrictEqual(numbers(fresh), [5, 6, 7]);
      assertFollows(fresh, node.at(4));
      assert.deepStrictEqual(chain, seen(node, 0, 7));
    }),
  );

  it.effect("a head whose parent nobody gives is nothing new, until it is a stretch ahead", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 30 });
      const upTo = (tip: number) =>
        Effect.gen(function* () {
          const step = yield* advance(seen(node, 0, 4), node.at(tip)).pipe(
            Effect.provideService(Transport.Transport, without(node, [tip - 1])),
            Effect.forkChild,
          );
          yield* TestClock.adjust("2 seconds");
          return yield* Fiber.join(step);
        });
      assert.deepStrictEqual(yield* upTo(20), [seen(node, 0, 4), []]);
      assert.deepStrictEqual(yield* upTo(21), [[node.at(21)], [node.at(21)]]);
    }),
  );

  it.effect("a head that what was seen follows is nothing new, on a node that is behind", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 8 });
      const from = (tip: number) =>
        advance(seen(node, 6, 6), node.at(tip)).pipe(
          Effect.provideService(Transport.Transport, without(node, [6])),
        );
      assert.deepStrictEqual(yield* from(5), [seen(node, 6, 6), []]);
      assert.deepStrictEqual(yield* from(3), [seen(node, 6, 6), []]);
    }),
  );

  it.effect("a parent that the node gives by its number alone is taken when it is the one", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 8 });
      const before = seen(node, 0, 7);
      node.reorg(2);
      const byNumberAlone = Transport.Transport.of({
        request: (method, params) =>
          method === "eth_getBlockByHash"
            ? Effect.succeed(null)
            : node.transport.request(method, params),
      });
      const [, fresh] = yield* advance(before, node.at()).pipe(
        Effect.provideService(Transport.Transport, byNumberAlone),
      );
      assertFollows(fresh, node.at(5));
      assert.deepStrictEqual(fresh.at(-1), node.at());
    }),
  );

  it.effect("a head as far ahead as what is remembered is still walked up to, block by block", () =>
    Effect.gen(function* () {
      // 256 blocks after the one that was seen
      const node = MockChain.make({ length: 257 });
      const { chain, steps } = yield* upToHead(node, seen(node, 0, 0));
      assert.deepStrictEqual(numbers(steps.flat()), numbers(seen(node, 1, 256)));
      assertFollows(steps.flat(), node.at(0));
      assert.strictEqual(node.count("eth_getBlockByNumber"), 255);
      // and the oldest of the 257 is forgotten
      assert.deepStrictEqual(chain, seen(node, 1, 256));
    }),
  );

  it.effect(
    "a head further ahead than that starts over: it comes alone, and no block is asked",
    () =>
      Effect.gen(function* () {
        // 257 blocks after the one that was seen
        const node = MockChain.make({ length: 258 });
        const before = seen(node, 0, 0);
        const { chain, steps } = yield* upToHead(node, before);
        assert.deepStrictEqual(steps, [[node.at(257)]]);
        // its parent was never given: that is how a watcher knows
        assert.notStrictEqual(steps[0]![0]!.parentHash, before[0]!.hash);
        assert.deepStrictEqual(chain, [node.at(257)]);
        assert.deepStrictEqual(node.calls, []);
      }),
  );

  it.effect("no more than the last blocks are remembered, over several heads", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 200 });
      const first = yield* upToHead(node, seen(node, 0, 0));
      assert.strictEqual(first.chain.length, 200);
      node.mine(100);
      const { chain } = yield* upToHead(node, first.chain);
      assert.deepStrictEqual(chain, seen(node, 44, 299));
    }),
  );

  it.effect(
    "a head below everything remembered is nothing new while what is remembered stands",
    () =>
      Effect.gen(function* () {
        const node = MockChain.make({ length: 23 });
        // a watcher that read block 22, then is pushed two blocks the node mined just before
        const before = seen(node, 22, 22);
        for (const stale of [node.at(20), node.at(21)]) {
          const [chain, fresh] = yield* advance(before, stale).pipe(
            Effect.provideService(Transport.Transport, node.transport),
          );
          assert.deepStrictEqual(fresh, []);
          assert.deepStrictEqual(chain, before);
        }
        // the oldest block remembered was asked for, to know that it is still there
        assert.deepStrictEqual(node.calls, [
          ["eth_getBlockByNumber", "0x16", false],
          ["eth_getBlockByNumber", "0x16", false],
        ]);
        // and the next block follows the one that was read
        node.mine();
        const { steps } = yield* upToHead(node, before);
        assert.deepStrictEqual(steps, [[node.at(23)]]);
      }),
  );

  it.effect("a head below everything remembered starts over when what was remembered is gone", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 23 });
      const before = seen(node, 22, 22);
      const parent = node.at(21).hash;
      // the chain now ends two blocks lower, on another block
      node.reorg(3, 1);
      const { chain, steps } = yield* upToHead(node, before);
      assert.deepStrictEqual(steps, [[node.at(20)]]);
      assert.deepStrictEqual(chain, [node.at(20)]);
      // it has no block 22: the parent of the one that was seen says whether it follows this head
      assert.deepStrictEqual(node.calls, [
        ["eth_getBlockByNumber", "0x16", false],
        ["eth_getBlockByHash", parent, false],
      ]);
    }),
  );

  it.effect("fails as the transport does", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ length: 6 });
      const down = new TransportError.TransportError({
        reason: { _tag: "Unreachable" },
        message: "The node is down",
      });
      const error = yield* advance(seen(node, 0, 2), node.at()).pipe(
        Effect.provideService(Transport.Transport, { request: () => Effect.fail(down) }),
        Effect.flip,
      );
      assert.strictEqual(error, down);
    }),
  );
});
