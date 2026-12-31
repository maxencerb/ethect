/** The block of a time. */
import { DateTime, Effect } from "effect";
import { noBlock } from "../internal/noBlock.ts";
import { stayingHere } from "../internal/onChain.ts";
import type { Error, Transport } from "../transport/service.ts";
import type { Head } from "./Block.ts";
import { BlockNotFound } from "./errors.ts";
import { latest } from "./heads.ts";
import { lastUntil, look } from "./search.ts";

/** A block, for a message: its number, and its time in Unix seconds. */
const said = ({ number, timestamp }: Head) => `block ${number}, of the second ${timestamp}`;

/**
 * The last block that was made at a time or before it: the one whose state is the state of the chain
 * at that time. Of several blocks of one second, it is the last one.
 *
 * No method of a node takes a time: the block is searched, two blocks at a look. A chain that kept
 * one pace takes 4 requests. A real one takes about 10 to 30, and rarely more than 60.
 *
 * It fails with `BlockNotFound` for a time before the first block, for one that a later block could
 * still have, and where the node dropped the block. It never gives another block instead. A block
 * near the head can still be replaced by a reorg.
 *
 * ```text
 * service   Transport
 * RPC       eth_getBlockByNumber: block 1 and the latest one, then two at each look. Block 0 too for
 *           a time before block 1
 * ```
 */
export const at: (
  time: DateTime.DateTime,
) => Effect.Effect<Head, BlockNotFound | Error, Transport> = Effect.fnUntraced(function* (
  time: DateTime.DateTime,
) {
  const second = BigInt(Math.floor(DateTime.toEpochMillis(time) / 1000));
  const none = (reason: BlockNotFound["reason"], why: string) =>
    new BlockNotFound({ reason, message: `No block for ${DateTime.formatIso(time)}: ${why}` });

  const [one, last] = yield* Effect.all([look(1n), latest], { concurrency: "unbounded" });
  if (last === undefined) return yield* Effect.fail(noBlock("latest"));
  if (last.timestamp <= second) {
    const why = `the chain is at ${said(last)}, and a later block could still be the one`;
    return yield* none({ _tag: "NotYet", latest: last }, why);
  }
  // a chain of one block has no block 1: its first one is the latest
  const start = last.number === 0n ? last : one;
  if (start !== undefined && start.timestamp > second) {
    // the first block of many chains says 1970, long before they started: it was made at no time
    const zero = yield* look(0n);
    if (zero !== undefined && zero.timestamp > 0n && zero.timestamp <= second) return zero;
    const first = zero !== undefined && zero.timestamp > 0n ? zero : start;
    return yield* none({ _tag: "BeforeFirst", first }, `the chain starts at ${said(first)}`);
  }
  const from = start ?? { number: 1n, timestamp: undefined };
  const [found, oldest] = yield* lastUntil(second, from, last);
  if ("hash" in found) return found;
  const why = `the node dropped it. The first one it has after that time is ${said(oldest)}`;
  return yield* none({ _tag: "Unavailable", oldest }, why);
}, stayingHere);
