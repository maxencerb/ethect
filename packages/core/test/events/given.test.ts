import { assert, describe, it } from "@effect/vitest";
import type { Hash } from "../../src/index.ts";
import type { Log } from "../../src/rpc.ts";
import * as Given from "../../src/events/sources/given.ts";
import * as MockNode from "./mockNode.ts";

/** The hash of a block, by its height and its fork. */
const hashOf = (block: number, fork = 0) =>
  `0x${fork.toString(16).padStart(2, "0")}${block.toString(16).padStart(62, "0")}` as Hash.Hash;

/** A log of the token, as a source gets it. */
const log = (block: number, index = 0, fork = 0): Log.Log => ({
  address: MockNode.token,
  topics: [MockNode.transfer],
  data: "0x",
  blockHash: hashOf(block, fork),
  blockNumber: BigInt(block),
  transactionHash: `0x${"00".repeat(32)}`,
  transactionIndex: index,
  logIndex: index,
  removed: false,
});

/** A range that was read, up to a head that is the end of it unless another is given. */
const range = (
  from: number,
  to: number,
  logs: ReadonlyArray<Log.Log>,
  { fork = 0, head = to } = {},
): Given.Told => ({
  fromBlock: BigInt(from),
  toBlock: BigInt(to),
  hash: hashOf(to, fork),
  replaces: false,
  head: BigInt(head),
  logs,
  ends: [{ number: BigInt(to), hash: hashOf(to, fork) }],
});

/**
 * What a source gives, as `+block/index` or `-block/index`, with the fork when it is not the first.
 * Where it says that the blocks are to be read again, that.
 */
const shown = (logs: ReadonlyArray<Log.Log> | undefined) =>
  logs === undefined
    ? ["read again"]
    : logs.map(({ removed, blockNumber, blockHash, logIndex }) => {
        const fork = Number(blockHash!.slice(0, 4));
        return `${removed ? "-" : "+"}${blockNumber}/${logIndex}${fork === 0 ? "" : ` of ${fork}`}`;
      });

/** The heights a source goes on from. */
const endsOf = (given: Given.Given) =>
  given
    .ends()
    .map(({ number }) => Number(number))
    .sort((a, b) => a - b);

const removed = (log: Log.Log): Log.Log => ({ ...log, removed: true });

describe("what a source remembers of the logs it gave", () => {
  it("gives a log once, and none from before the first block asked for", () => {
    const given = Given.from(10n);
    const take = (log: Log.Log) => shown(given.take(log));
    assert.deepStrictEqual(take(log(9)), []);
    assert.deepStrictEqual(take(log(10)), ["+10/0"]);
    assert.deepStrictEqual(take(log(10)), []);
    assert.deepStrictEqual(take(log(10, 1)), ["+10/1"]);
    // a log that is in no block is not one a source gives
    assert.deepStrictEqual(take({ ...log(11), blockHash: null }), []);
    assert.deepStrictEqual(take({ ...log(11), blockNumber: null }), []);
  });

  it("takes back what the node takes back, once, and gives it again when it comes back", () => {
    const given = Given.from(0n);
    const take = (log: Log.Log) => shown(given.take(log));
    // a log that was never given is not taken back
    assert.deepStrictEqual(take(removed(log(5))), []);
    assert.deepStrictEqual(take(log(5)), ["+5/0"]);
    assert.deepStrictEqual(take(removed(log(5))), ["-5/0"]);
    assert.deepStrictEqual(take(removed(log(5))), []);
    assert.deepStrictEqual(take(log(5)), ["+5/0"]);
  });

  it("knows the logs of the last 256 blocks at least, and forgets those before 320", () => {
    const given = Given.from(0n);
    const take = (log: Log.Log) => shown(given.take(log));
    take(log(100));
    take(log(356));
    // still known, as far back as a reorg is followed
    assert.deepStrictEqual(take(removed(log(100))), ["-100/0"]);
    assert.deepStrictEqual(take(removed(log(356))), ["-356/0"]);
    take(log(100));
    take(log(500));
    // forgotten, and not given again
    assert.deepStrictEqual(take(log(100)), []);
    assert.deepStrictEqual(take(log(500)), []);
  });

  it("reads again when a log says that the chain was replaced below what it holds", () => {
    const blocks = [90, 93, 95].map((block) => log(block));
    const held = () => {
      const given = Given.from(0n);
      given.take(range(0, 80, []));
      blocks.forEach(given.take);
      return given;
    };
    // the same block, or one below it, of another chain: the ends that are before it are asked about
    for (const [block, ends] of [
      [95, [80, 90, 93]],
      [91, [80, 90]],
      [3, [80]],
    ] as const) {
      const given = held();
      assert.isUndefined(given.take(log(block, 0, 1)));
      assert.deepStrictEqual(endsOf(given), [...ends]);
      // it is given with what is read, after what was replaced, however short the new chain is
      const read = range(0, block, [log(block, 0, 1)], { fork: 1 });
      const gone = blocks.map(({ blockNumber }) => `-${blockNumber}/0`);
      assert.deepStrictEqual(shown(given.take(read)), [...gone, `+${block}/0 of 1`]);
      // and what the node tells of it from then on is given
      assert.deepStrictEqual(shown(given.take(log(block + 1, 0, 1))), [`+${block + 1}/0 of 1`]);
    }
    // so is one at the height of the first block of all, whose log is forgotten, and none is held
    const old = Given.from(10n);
    old.take(log(10));
    old.take(range(11, 600, []));
    assert.isUndefined(old.take(log(10, 0, 1)));
    // a node that takes its blocks back first tells of a reorg itself
    const given = held();
    assert.deepStrictEqual(shown(given.take(removed(log(95)))), ["-95/0"]);
    assert.deepStrictEqual(shown(given.take(log(94, 0, 1))), ["+94/0 of 1"]);
    // at the same height too: nothing is read again for it
    const same = held();
    same.take(removed(log(95)));
    assert.deepStrictEqual(shown(same.take(log(95, 0, 1))), ["+95/0 of 1"]);
  });

  it("asks about the last block it forgot when the chain is replaced before that one", () => {
    const deep = () => {
      const given = Given.from(0n);
      given.take(range(0, 10, []));
      for (let block = 100; block <= 500; block += 100) given.take(log(block));
      return given;
    };
    // the logs of blocks 100 and 200 are forgotten
    assert.strictEqual(deep().floor(), 201n);
    for (const told of [log(60, 0, 1), log(200, 0, 1), removed(log(100))]) {
      const given = deep();
      assert.isUndefined(given.take(told));
      assert.deepStrictEqual(endsOf(given), [10, 200]);
    }
    assert.deepStrictEqual(deep().take(log(200)), []);
  });

  it("a range takes back what its blocks no longer hold, before it gives what is new", () => {
    const given = Given.from(0n);
    const [first, second, third] = [log(100), log(101), log(101, 1)];
    assert.deepStrictEqual(shown(given.take(range(0, 101, [first, second, third]))), [
      "+100/0",
      "+101/0",
      "+101/1",
    ]);
    // the same range again changes nothing
    assert.deepStrictEqual(given.take(range(0, 101, [first, second, third])), []);
    // block 101 was replaced
    assert.deepStrictEqual(
      shown(given.take(range(100, 101, [first, log(101, 0, 1)], { fork: 1 }))),
      ["-101/0", "-101/1", "+101/0 of 1"],
    );
  });

  it("a range takes back nothing of the blocks after it, unless the chain ends there", () => {
    const read = (fork: number, head: number) => {
      const given = Given.from(0n);
      given.take(range(0, 10, [log(8), log(9), log(10)]));
      return shown(given.take(range(8, 9, [log(9, 0, fork)], { fork, head })));
    };
    // more ranges come, up to the head
    assert.deepStrictEqual(read(1, 12), ["-8/0", "-9/0", "+9/0 of 1"]);
    // the head is block 9 now: block 10 was replaced with what is before it
    assert.deepStrictEqual(read(1, 9), ["-8/0", "-9/0", "-10/0", "+9/0 of 1"]);
    // nothing before it was replaced: the node that was read is behind
    const given = Given.from(0n);
    given.take(range(0, 10, [log(8), log(9), log(10)]));
    assert.deepStrictEqual(given.take(range(8, 9, [log(8), log(9)])), []);
  });

  it("goes on from the ends of the ranges, and from each block that held a log", () => {
    const given = Given.from(0n);
    given.take(range(0, 90, [log(50)]));
    given.take(log(93));
    given.take(log(95));
    // the blocks up to 94 were all given: more logs of block 95 may come
    assert.deepStrictEqual(endsOf(given), [50, 90, 93]);
  });

  it("goes on from well before when a reading was not over", () => {
    const given = Given.from(0n);
    given.take(range(0, 90, [log(50), log(75)]));
    const over = given.ends();
    given.take(log(120));
    // the node may be ahead of the one that is read: what is between them was not given
    assert.deepStrictEqual(endsOf(given), [50]);
    // a reading that was left says nothing: another one is under way
    given.take({ fromBlock: 75n, toBlock: 106n, logs: [log(75), log(95)], over });
    assert.deepStrictEqual(endsOf(given), [50, 75, 90]);
  });

  it("follows what the node tells once a reading is over", () => {
    const given = Given.from(0n);
    given.take(range(0, 90, []));
    given.take({ fromBlock: 83n, toBlock: 98n, logs: [], over: given.ends() });
    given.take(log(120));
    given.take(log(125));
    assert.deepStrictEqual(
      given.ends().map(({ number }) => number),
      [90n, 120n],
    );
  });

  it("does not give again a log it forgot when a node that is far behind tells of it", () => {
    const given = Given.from(0n);
    given.take(range(0, 600, [log(10), log(590)]));
    assert.deepStrictEqual(given.take(log(10)), []);
  });

  it("says the lowest block that a range lacks, and the lowest it took back", () => {
    const given = Given.from(0n);
    given.take(range(0, 90, [log(50), log(70), log(80), log(90)]));
    const lacked = (logs: ReadonlyArray<Log.Log>) =>
      given.lacked({ fromBlock: 60n, toBlock: 85n, logs });
    assert.deepStrictEqual(lacked([]), { number: 70n, hash: hashOf(70) });
    assert.deepStrictEqual(lacked([log(80)]), { number: 70n, hash: hashOf(70) });
    assert.deepStrictEqual(lacked([log(70)]), { number: 80n, hash: hashOf(80) });
    assert.deepStrictEqual(lacked([log(70), log(80)]), undefined);
    // the last block of the range is one of it, and the next one is not
    assert.deepStrictEqual(given.lacked({ fromBlock: 71n, toBlock: 80n, logs: [] })?.number, 80n);
    assert.isUndefined(given.lacked({ fromBlock: 71n, toBlock: 79n, logs: [] }));
    assert.strictEqual(given.lowest(), undefined);
    given.take(range(60, 90, [log(90)]));
    assert.strictEqual(given.lowest(), 70n);
    given.ends();
    assert.strictEqual(given.lowest(), undefined);
  });

  it("does not give again the logs it forgot when their blocks are read again", () => {
    const given = Given.from(0n);
    given.take(range(0, 600, [log(10), log(590)]));
    // the end of that range was replaced, and there was none before it
    assert.deepStrictEqual(
      shown(given.take(range(0, 601, [log(10), log(590), log(601, 0, 1)], { fork: 1 }))),
      ["+601/0 of 1"],
    );
  });

  it("does not give again what a range took back, when a node that is behind tells of it", () => {
    const given = Given.from(0n);
    given.take(range(0, 90, [log(90)]));
    given.ends();
    assert.deepStrictEqual(shown(given.take(range(90, 90, [], { fork: 1 }))), ["-90/0"]);
    assert.deepStrictEqual(given.take(log(90)), []);
  });
});
