import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { Transport } from "../../src/index.ts";
import type { Log } from "../../src/rpc.ts";
import * as Given from "../../src/events/sources/given.ts";
import * as MockNode from "./mockNode.ts";

const over = (node: MockNode.MockNode) =>
  Effect.provideService(Transport.Transport, node.transport);

const criteria = { address: MockNode.token, topics: [MockNode.transfer] };

/** A log of the token, as a source gets it. */
const log = (block: number, index = 0, fork = 0): Log.Log => ({
  address: MockNode.token,
  topics: [MockNode.transfer],
  data: "0x",
  blockHash: `0x${fork.toString(16).padStart(2, "0")}${block.toString(16).padStart(62, "0")}`,
  blockNumber: BigInt(block),
  transactionHash: `0x${"00".repeat(32)}`,
  transactionIndex: index,
  logIndex: index,
  removed: false,
});

/** The blocks of the last request for logs. */
const asked = (node: MockNode.MockNode) => {
  const [filter] = node.called("eth_getLogs").at(-1)!;
  const { fromBlock, toBlock } = filter as Record<string, string>;
  return `${Number(fromBlock)}..${toBlock}`;
};

describe("what a source remembers of the logs it gave", () => {
  it("gives a log once, and none from before the first block asked for", () => {
    const given = Given.from(10n);
    assert.isFalse(given.fresh(log(9)));
    assert.isTrue(given.fresh(log(10)));
    assert.isFalse(given.fresh(log(10)));
    assert.isTrue(given.fresh(log(10, 1)));
    // the same place in another version of the block is another log
    assert.isTrue(given.fresh(log(10, 0, 1)));
    // a log that is in no block is not one a source gives
    assert.isFalse(given.fresh({ ...log(11), blockHash: null }));
    assert.isFalse(given.fresh({ ...log(11), blockNumber: null }));
  });

  it("takes back what it gave, once, and gives it again when it comes back", () => {
    const given = Given.from(0n);
    const removed = { ...log(5), removed: true };
    // a log that was never given is not taken back
    assert.isFalse(given.fresh(removed));
    assert.isTrue(given.fresh(log(5)));
    assert.isTrue(given.fresh(removed));
    assert.isFalse(given.fresh(removed));
    assert.isTrue(given.fresh(log(5)));
  });

  it("knows the logs of the last 64 blocks, and no more", () => {
    const given = Given.from(0n);
    assert.isTrue(given.fresh(log(100)));
    assert.isTrue(given.fresh(log(164)));
    // still known: 64 blocks behind the last log
    assert.isFalse(given.fresh(log(100)));
    assert.isTrue(given.fresh(log(300)));
    // forgotten: too far behind to be read again
    assert.isTrue(given.fresh(log(100)));
    assert.isFalse(given.fresh(log(300)));
  });

  it.effect("reads what was missed from 64 blocks before the last log given", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 200 });
      yield* Effect.gen(function* () {
        const given = Given.from(20n);
        // nothing was given: from the first block asked for
        assert.deepStrictEqual(yield* given.missed(criteria), []);
        assert.strictEqual(asked(node), "20..latest");
        // nothing was read: every block up to the head is done
        assert.strictEqual(given.next(), 200n);
        yield* given.missed(criteria);
        assert.strictEqual(asked(node), "136..latest");
      }).pipe(over(node));
    }),
  );

  it.effect("moves on as the logs it read are given, and not before", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 100 });
      node.emit();
      node.chain.mine(10);
      node.emit();
      node.chain.mine(10);
      yield* Effect.gen(function* () {
        const given = Given.from(0n);
        const logs = yield* given.missed(criteria);
        assert.deepStrictEqual(
          logs.map((read) => read.blockNumber),
          [100n, 111n],
        );
        // read, and not given: a connection that drops now loses nothing
        assert.strictEqual(given.next(), 0n);
        assert.deepStrictEqual((yield* given.missed(criteria)).length, 2);
        assert.strictEqual(asked(node), "0..latest");

        assert.isTrue(given.fresh(logs[0]!));
        assert.strictEqual(given.next(), 100n);
        assert.isTrue(given.fresh(logs[1]!));
        assert.strictEqual(given.next(), 111n);
        // read again from 64 blocks before: what was given is not given twice
        const again = yield* given.missed(criteria);
        assert.strictEqual(asked(node), "47..latest");
        assert.deepStrictEqual(again.map(given.fresh), [false, false]);
      }).pipe(over(node));
    }),
  );

  it.effect("takes back the logs whose block the chain replaced, before what replaced them", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 100 });
      node.emit();
      node.emit(2);
      node.emit();
      yield* Effect.gen(function* () {
        const given = Given.from(0n);
        const read = yield* given.missed(criteria);
        assert.deepStrictEqual(read.map(given.fresh), [true, true, true, true]);
        // nothing was replaced: each block that held a log is asked for, and nothing is taken back
        node.calls.length = 0;
        assert.deepStrictEqual((yield* given.missed(criteria)).map(given.fresh), [
          false,
          false,
          false,
          false,
        ]);
        assert.deepStrictEqual(node.called("eth_getBlockByNumber"), [
          ["0x64", false],
          ["0x65", false],
          ["0x66", false],
          ["latest", false],
        ]);

        // the last two blocks are replaced, by one that holds a log and one that holds none
        node.reorg(2, 0);
        node.emit();
        node.chain.mine();
        const after = yield* given.missed(criteria);
        assert.deepStrictEqual(
          after.map((log) => [log.removed, log.blockNumber, log.logIndex]),
          [
            // the two logs of block 101 and the one of block 102, taken back in the order they were given
            [true, 101n, 0],
            [true, 101n, 1],
            [true, 102n, 0],
            // then what the range holds: the log that still stands, and the one that replaced them
            [false, 100n, 0],
            [false, 101n, 0],
          ],
        );
        assert.deepStrictEqual(after.map(given.fresh), [true, true, true, false, true]);
        // taken back once: the blocks that are gone are not asked for again
        node.calls.length = 0;
        assert.deepStrictEqual((yield* given.missed(criteria)).map(given.fresh), [false, false]);
        assert.deepStrictEqual(node.called("eth_getBlockByNumber"), [
          ["0x64", false],
          ["0x65", false],
          ["latest", false],
        ]);
      }).pipe(over(node));
    }),
  );

  it.effect("asks for the blocks of the last 64 that held a log, and for no other", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 10 });
      for (let block = 0; block < 100; block++) node.emit();
      yield* Effect.gen(function* () {
        const given = Given.from(0n);
        // a hundred blocks, each with a log that is given
        (yield* given.missed(criteria)).forEach(given.fresh);
        assert.strictEqual(given.next(), 109n);
        node.calls.length = 0;
        yield* given.missed(criteria);
        const asked = node
          .called("eth_getBlockByNumber")
          .map(([block]) => block)
          .filter((block) => block !== "latest")
          .map(Number);
        // as far back as a reorg is followed: 64 blocks behind the last log given
        assert.deepStrictEqual(
          asked,
          Array.from({ length: 65 }, (_, index) => 45 + index).slice(-64),
        );
      }).pipe(over(node));
    }),
  );

  it.effect("never asks for a range that starts after the head", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 10 });
      yield* Effect.gen(function* () {
        // a block that is not mined yet: the mock node refuses a range that starts after its head
        const given = Given.from(50n);
        assert.deepStrictEqual(yield* given.missed(criteria), []);
        assert.strictEqual(asked(node), "9..latest");
        assert.strictEqual(given.next(), 50n);
      }).pipe(over(node));
    }),
  );
});
