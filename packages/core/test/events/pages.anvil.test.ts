import { assert } from "@effect/vitest";
import { Effect, Fiber } from "effect";
import { Block, Ev } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { Transfer } from "../contract/definitions.ts";
import { anvil, everyTransport } from "../harness/anvil.ts";
import * as Chain from "../harness/chain.ts";
import * as Refusing from "../harness/refusing.ts";
import { blocksLive, collecting, setup } from "./kit.ts";

// Over HTTP the node is asked: a test does not wait for the pace of a chain.
const quickly = Effect.provideService(Block.Interval, "20 millis");

type Page = Ev.Page<typeof Transfer>;

const values = (events: ReadonlyArray<{ readonly value: bigint }>) =>
  events.map((event) => Number(event.value));

/** Each page starts at the block after the one before it, and holds the hash of its last block. */
const assertFollowing = (pages: ReadonlyArray<Page>) =>
  Effect.gen(function* () {
    for (const [index, page] of pages.entries()) {
      assert.isAtMost(Number(page.fromBlock), Number(page.toBlock));
      if (index > 0) assert.strictEqual(page.fromBlock, pages[index - 1]!.toBlock + 1n);
      assert.isTrue(
        page.events.every(
          ({ log }) => log.blockNumber >= page.fromBlock && log.blockNumber <= page.toBlock,
        ),
      );
    }
    const last = pages.at(-1)!;
    assert.strictEqual(last.hash, (yield* Eth.getBlockByNumber(last.toBlock, false))!.hash);
  });

/**
 * What an indexer keeps, with the one rule of a page: a page that does not start at the block
 * after the last one replaces everything from its first block on.
 */
const store = () => {
  let events: ReadonlyArray<InstanceType<typeof Transfer>> = [];
  let cursor: bigint | undefined;
  let replaced = 0;
  return {
    save: (page: Page) => {
      if (cursor !== undefined && page.fromBlock !== cursor) replaced++;
      events = [
        ...events.filter((event) => event.log.blockNumber < page.fromBlock),
        ...page.events,
      ];
      cursor = page.toBlock + 1n;
    },
    events: () => events,
    cursor: () => cursor,
    /** How many pages did not follow the one before. */
    replaced: () => replaced,
  };
};

everyTransport("Ev.pages", (it) => {
  it.effect("gives the past as a page, then a page for each block, with or without events", () =>
    Effect.gen(function* () {
      const { address, bob, mint } = yield* setup;
      const first = (yield* mint(bob, 1n)).blockNumber;
      yield* mint(bob, 2n);
      yield* blocksLive;
      const head = yield* Eth.blockNumber();
      const { seen, until } = yield* collecting(Ev.pages(Transfer, { address, fromBlock: first }));
      yield* until(1);
      // the past, in one page
      assert.deepStrictEqual(
        [seen[0]!.fromBlock, seen[0]!.toBlock, values(seen[0]!.events)],
        [first, head, [1, 2]],
      );
      // each one is given before the next is mined: two that come together are one page
      yield* Chain.mine();
      yield* until(2);
      yield* mint(bob, 3n);
      yield* until(3);
      assert.deepStrictEqual(
        seen.slice(1).map((page) => [page.fromBlock, page.toBlock, values(page.events)]),
        [
          [head + 1n, head + 1n, []],
          [head + 2n, head + 2n, [3]],
        ],
      );
      yield* assertFollowing(seen);
    }).pipe(quickly),
  );

  it.effect(
    "stopped and started again after its last page, loses nothing and gives nothing twice",
    () =>
      Effect.gen(function* () {
        const { address, bob, mint } = yield* setup;
        yield* blocksLive;
        const kept = store();
        const index = (fromBlock: bigint) => collecting(Ev.pages(Transfer, { address, fromBlock }));
        const first = (yield* mint(bob, 1n)).blockNumber;

        const one = yield* index(first);
        yield* mint(bob, 2n);
        yield* one.when(() => one.seen.at(-1)?.toBlock === first + 1n);
        yield* Fiber.interrupt(one.fiber);
        one.seen.forEach(kept.save);
        // mined while nothing was indexing
        yield* mint(bob, 3n);
        yield* Chain.mine();
        yield* mint(bob, 4n);

        const two = yield* index(kept.cursor()!);
        yield* mint(bob, 5n);
        yield* two.when(() => two.seen.at(-1)?.toBlock === first + 5n);
        two.seen.forEach(kept.save);
        assert.deepStrictEqual(values(kept.events()), [1, 2, 3, 4, 5]);
        assert.strictEqual(kept.replaced(), 0);
        yield* assertFollowing([...one.seen, ...two.seen]);
      }).pipe(quickly),
  );

  it.effect(
    "after a reorg, gives a page that starts earlier: a store that replaces from there is right",
    () =>
      Effect.gen(function* () {
        const { address, bob, mint } = yield* setup;
        yield* blocksLive;
        const kept = store();
        const first = (yield* mint(bob, 1n)).blockNumber;
        const { seen, when } = yield* collecting(Ev.pages(Transfer, { address, fromBlock: first }));
        yield* mint(bob, 2n);
        yield* mint(bob, 3n);
        yield* when(() => seen.at(-1)?.toBlock === first + 2n);
        const before = seen.length;

        // the blocks of 2 and 3 are replaced by blocks that hold nothing
        yield* Chain.reorg(2);
        const { blockNumber } = yield* mint(bob, 4n);
        yield* when(() => seen.length > before && seen.at(-1)?.toBlock === blockNumber);
        // the first page after the reorg starts at the first block that changed
        assert.strictEqual(seen[before]!.fromBlock, first + 1n);
        assert.notStrictEqual(seen[before]!.fromBlock, seen[before - 1]!.toBlock + 1n);
        yield* assertFollowing(seen.slice(before));

        seen.forEach(kept.save);
        assert.strictEqual(kept.replaced(), 1);
        // with the one rule, the store holds what the chain holds
        assert.deepStrictEqual(values(kept.events()), [1, 4]);
        assert.deepStrictEqual(
          kept.events().map((event) => event.log.blockHash),
          (yield* Ev.logs(Transfer, { address, fromBlock: first })).map(
            (event) => event.log.blockHash,
          ),
        );
      }).pipe(quickly),
  );

  it.effect("with confirmations, gives no block that a reorg can still replace", () =>
    Effect.gen(function* () {
      const { address, bob, mint } = yield* setup;
      yield* blocksLive;
      const first = (yield* mint(bob, 1n)).blockNumber;
      const { seen, when } = yield* collecting(
        Ev.pages(Transfer, { address, fromBlock: first, confirmations: 3 }),
      );
      yield* mint(bob, 2n);
      yield* mint(bob, 3n);
      // two blocks are replaced: fewer than the confirmations
      yield* Chain.reorg(2);
      yield* mint(bob, 4n);
      yield* Chain.mine(3);
      const head = yield* Eth.blockNumber();
      yield* when(() => seen.at(-1)?.toBlock === head - 3n);
      // every page follows the one before: nothing that was given was replaced
      yield* assertFollowing(seen);
      assert.deepStrictEqual(values(seen.flatMap((page) => page.events)), [1, 4]);
    }).pipe(quickly),
  );
});

anvil("Ev.pages over a node that refuses a wide range", (it) => {
  it.effect("gives the past in pages the node accepts: every event, once", () =>
    Effect.gen(function* () {
      const { address, bob, mint } = yield* setup;
      for (let value = 1n; value <= 28n; value++) yield* mint(bob, value);
      const head = yield* Eth.blockNumber();
      const { seen, when } = yield* collecting(Ev.pages(Transfer, { address, fromBlock: 0n })).pipe(
        Refusing.over({ maxRange: 5 }),
      );
      yield* when(() => seen.at(-1)?.toBlock === head);
      // the blocks next to the head are read one by one, and no width is refused for them
      const past = seen.filter((page) => page.toBlock <= head - 16n);
      assert.isTrue(past.every((page) => page.toBlock - page.fromBlock < 5n));
      assert.strictEqual(past.at(-1)!.toBlock, head - 16n);
      assert.isAtLeast(past.length, 3);
      assert.strictEqual(seen[0]!.fromBlock, 0n);
      yield* assertFollowing(seen);
      assert.deepStrictEqual(
        values(seen.flatMap((page) => page.events)),
        Array.from({ length: 28 }, (_, index) => index + 1),
      );
    }).pipe(quickly),
  );
});
