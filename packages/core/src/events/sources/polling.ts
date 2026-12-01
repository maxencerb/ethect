import { Effect, Stream } from "effect";
import * as Block from "../../chain/Block.ts";
import type * as Log from "../../rpc/shapes/chain/Log.ts";
import type { Error, Transport } from "../../transport/service.ts";
import { type Blocks, onChain, remember, remembered, settle } from "../blocks.ts";
import { logsIn } from "../criteria.ts";
import { between } from "../range.ts";
import type { Asked, Source } from "../Source.ts";

/** The block a log that was read is in. */
const blockOf = (log: Log.Log) => log.blockNumber ?? 0n;

const placeOf = (log: Log.Log) => `${log.blockHash}:${log.logIndex}`;

/** Whether a log is none of some logs: the same place in the same block is the same log. */
const absentFrom = (logs: ReadonlyArray<Log.Log>) => {
  const places = new Set(logs.map(placeOf));
  return (log: Log.Log) => !places.has(placeOf(log));
};

/**
 * The logs of each block `Block.watch` gives, read by the hash of the block.
 *
 * - The blocks before the first head are read as a range: the past, when
 *   `fromBlock` is in it.
 * - A head whose parent was given earlier starts a reorg: the logs given for
 *   the blocks it replaces are given again, as `removed`, oldest first.
 * - A head whose parent was never given: the blocks remembered are checked,
 *   and those from the first one that changed, or after the last block read,
 *   are read as a range.
 */
export const polled = ({
  fromBlock,
  ...criteria
}: Asked): Stream.Stream<Log.Log, Error, Transport> =>
  Stream.suspend(() => {
    let known: Blocks = [];
    // the logs given, of the latest blocks: what a reorg takes back
    let given: ReadonlyArray<Log.Log> = [];
    // the first block that was not read
    let next = fromBlock;

    const read = Effect.fnUntraced(function* (head: Block.Head) {
      const { standing, replacedFrom } = yield* settle(known, head);
      // from where the chain replaced what was remembered, the blocks are read again
      const from = replacedFrom ?? next;
      if (from < next) next = from < fromBlock ? fromBlock : from;
      // the blocks before the head that were not read: none, while no block is skipped
      const before = next < head.number ? yield* between(criteria, next, head.number - 1n) : [];
      const reached = next <= head.number;
      const at = reached ? yield* onChain(head, logsIn(criteria, { blockHash: head.hash })) : [];
      // A head the chain replaced before it was read is not read: the one that takes its place is.
      if (at === undefined) next = head.number;
      else if (reached) next = head.number + 1n;
      known = at === undefined ? standing : remember(standing, head).slice(-remembered);

      // What was given of the blocks read again, and is not there any more, is taken back. What
      // is still there is not given twice: where a reorg starts is not always known exactly.
      const read = [...before, ...(at ?? [])];
      const had = given.filter((log) => blockOf(log) >= from);
      const lost = had.filter(absentFrom(read));
      const fresh = read.filter(absentFrom(had));
      given = [...given.filter((log) => blockOf(log) < from), ...read].filter(
        (log) => blockOf(log) >= next - BigInt(remembered),
      );
      return [...lost.map((log) => ({ ...log, removed: true })), ...fresh];
    });

    return Block.watch.pipe(Stream.mapEffect(read), Stream.flattenIterable);
  });

/** `eth_getLogs` for each new block, by its hash. */
export const polling: Source = { logs: polled };
