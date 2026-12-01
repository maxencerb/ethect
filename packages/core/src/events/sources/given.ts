/**
 * What a source remembers of the logs it gave: which ones, so that none is
 * given twice, and up to where, so that what a gap hid can be read.
 */
import { Effect } from "effect";
import type * as Log from "../../rpc/shapes/chain/Log.ts";
import type { Error, Transport } from "../../transport/service.ts";
import { numberOf, remembered } from "../blocks.ts";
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
   * The logs a node did not send: those of the last blocks read, as far back
   * as a reorg is followed, and of every block since, as `Ev.logs` reads them.
   */
  readonly missed: (criteria: Criteria) => Effect.Effect<ReadonlyArray<Log.Log>, Error, Transport>;
}

/** The memory of a source that is asked for the logs from `fromBlock` on. */
export const from = (fromBlock: bigint): Given => {
  let next = fromBlock;
  // The logs given, of the latest blocks: those a gap, or a filter that starts, can show again.
  const given = new Map<string, bigint>();

  // where `next` was when the logs of blocks far behind it were last forgotten
  let swept = fromBlock;

  const reach = (block: bigint) => {
    if (block <= next) return;
    next = block;
    if (next - swept < BigInt(remembered)) return;
    swept = next;
    for (const [key, at] of given) if (at < next - BigInt(remembered)) given.delete(key);
  };

  return {
    next: () => next,
    fresh: ({ blockHash, blockNumber, logIndex, removed }) => {
      if (blockHash === null || blockNumber === null || logIndex === null) return false;
      if (blockNumber < fromBlock) return false;
      const key = `${blockHash}:${logIndex}`;
      // only what was given is taken back
      if (removed === true) return given.delete(key);
      if (given.has(key)) return false;
      if (blockNumber >= next - BigInt(remembered)) given.set(key, blockNumber);
      // the logs of a block come together: those of the blocks before it were all given
      reach(blockNumber);
      return true;
    },
    missed: Effect.fnUntraced(function* (criteria) {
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
      return logs;
    }),
  };
};
