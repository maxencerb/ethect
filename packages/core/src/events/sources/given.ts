/**
 * What a source remembers of the logs it gave: which ones, so that none is
 * given twice, up to where, so that what a gap hid can be read, and in which
 * blocks, so that what the chain replaced during a gap can be taken back.
 */
import { Effect } from "effect";
import { byNumber } from "../../chain/heads.ts";
import type * as Log from "../../rpc/shapes/chain/Log.ts";
import type { Error, Transport } from "../../transport/service.ts";
import { type Block, numberOf, remembered } from "../blocks.ts";
import type { Criteria } from "../criteria.ts";
import { between } from "../range.ts";

/** What a source remembers of the logs it gave. */
export interface Given {
  /** The first block whose logs may not all have been given. */
  readonly next: () => bigint;
  /**
   * Whether a log is to be given: it is in a block, at or after the first one
   * asked for, and was not given already. A log the chain took back
   * (`removed`) is given when the log itself was, and so is the same log when
   * it comes back.
   */
  readonly fresh: (log: Log.Log) => boolean;
  /**
   * What a gap hid, to give once a node tells again: after a connection, or
   * a filter, was replaced.
   *
   * - First the logs that were given and are no longer on the chain, as
   *   `removed`: nobody was there to be told of a reorg. Each block that held
   *   a log is asked for by its number (`eth_getBlockByNumber`), 64 at most.
   * - Then the logs a node did not send: those of the last blocks read, as far
   *   back as a reorg is followed, and of every block since, as `Ev.logs`
   *   reads them.
   */
  readonly missed: (criteria: Criteria) => Effect.Effect<ReadonlyArray<Log.Log>, Error, Transport>;
}

/** A log that was given, with the block it is in. */
interface Held {
  readonly log: Log.Log;
  readonly block: Block;
}

/** The memory of a source that is asked for the logs from `fromBlock` on. */
export const from = (fromBlock: bigint): Given => {
  let next = fromBlock;
  // The logs given, of the latest blocks: those a gap, or a filter that starts, can show again,
  // and those a reorg may have replaced while nobody was told.
  const given = new Map<string, Held>();

  // where `next` was when the logs of blocks far behind it were last forgotten
  let swept = fromBlock;

  /** Whether a block is among the last ones: as far back as a reorg is followed. */
  const recent = (number: bigint) => number >= next - BigInt(remembered);

  const reach = (block: bigint) => {
    if (block <= next) return;
    next = block;
    if (next - swept < BigInt(remembered)) return;
    swept = next;
    for (const [key, held] of given) if (!recent(held.block.number)) given.delete(key);
  };

  /**
   * The logs given whose block the chain replaced, as taken back. Only the node tells of a
   * reorg, and during a gap it had nobody to tell: each block that held a log is asked for.
   */
  const takenBack = Effect.gen(function* () {
    const blocks = new Map<string, Block>();
    for (const { block } of given.values()) if (recent(block.number)) blocks.set(block.hash, block);
    const held = [...blocks.values()].slice(-remembered);
    const stands = yield* Effect.forEach(
      held,
      (block) => Effect.map(byNumber(block.number), (now) => now?.hash === block.hash),
      { concurrency: "unbounded" },
    );
    const replaced = new Set(held.filter((_, index) => !stands[index]).map((block) => block.hash));
    return [...given.values()]
      .filter(({ block }) => replaced.has(block.hash))
      .map(({ log }): Log.Log => ({ ...log, removed: true }));
  });

  return {
    next: () => next,
    fresh: (log) => {
      const { blockHash: hash, blockNumber: number, logIndex, removed } = log;
      if (hash === null || number === null || logIndex === null) return false;
      if (number < fromBlock) return false;
      const key = `${hash}:${logIndex}`;
      // only what was given is taken back
      if (removed === true) return given.delete(key);
      if (given.has(key)) return false;
      if (recent(number)) given.set(key, { log, block: { number, hash } });
      // the logs of a block come together: those of the blocks before it were all given
      reach(number);
      return true;
    },
    missed: Effect.fnUntraced(function* (criteria) {
      // what the chain took back goes before what replaced it, which is among what is read next
      const lost = yield* takenBack;
      // The head is read first, to bound the range: a node refuses one that starts after its
      // head, and the block after the last one read may not be there yet.
      const head = yield* numberOf("latest");
      // Read from as far back as a reorg is followed: the blocks a reorg replaced while nothing
      // was listening hold logs that were not given. Those that were are not given twice.
      const back = next - BigInt(remembered);
      const from = back < fromBlock ? fromBlock : back;
      const logs = yield* between(criteria, from < head ? from : head, "latest");
      // Logs that are read are not given yet: where to read from moves as they are. With none,
      // every block up to the head is done.
      if (logs.length === 0) reach(head + 1n);
      return [...lost, ...logs];
    }),
  };
};
