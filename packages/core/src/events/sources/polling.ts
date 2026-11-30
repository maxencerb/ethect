import { Effect, Stream } from "effect";
import * as Block from "../../chain/Block.ts";
import type * as Log from "../../rpc/shapes/chain/Log.ts";
import type { Error, Transport } from "../../transport/service.ts";
import { type Blocks, remember, remembered, settle } from "../blocks.ts";
import { logsIn } from "../criteria.ts";
import { between } from "../range.ts";
import type { Asked, Source } from "../Source.ts";

/** The block a log that was read is in. */
const blockOf = (log: Log.Log) => log.blockNumber ?? 0n;

/**
 * The logs of each block `Block.watch` gives, read by the hash of the block.
 *
 * - The blocks before the first head are read as a range: the past, when
 *   `fromBlock` is in it.
 * - A head whose parent was given earlier starts a reorg: the logs given for
 *   the blocks it replaces are given again, as `removed`, oldest first.
 * - A head whose parent was never given: the blocks remembered are checked,
 *   and those between the last block read and the head are read as a range.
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
      // what the chain replaced is taken back, and is read again from there
      const from = replacedFrom ?? next;
      const lost = given.filter((log) => blockOf(log) >= from);
      if (from < next) next = from < fromBlock ? fromBlock : from;
      // the blocks before the head that were not read: none, while no block is skipped
      const before = next < head.number ? yield* between(criteria, next, head.number - 1n) : [];
      const at = next <= head.number ? yield* logsIn(criteria, { blockHash: head.hash }) : [];
      if (next <= head.number) next = head.number + 1n;
      known = remember(standing, head).slice(-remembered);
      given = [...given.filter((log) => blockOf(log) < from), ...before, ...at].filter(
        (log) => blockOf(log) >= next - BigInt(remembered),
      );
      return [...lost.map((log) => ({ ...log, removed: true })), ...before, ...at];
    });

    return Block.watch.pipe(Stream.mapEffect(read), Stream.flattenIterable);
  });

/** `eth_getLogs` for each new block, by its hash. */
export const polling: Source = { logs: polled };
