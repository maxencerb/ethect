/**
 * The block of the L2 that a time falls in: the last one made at that time or before it, which
 * is the one a game about a time takes the state of. Found from the pace of the chain, in one
 * look when it is steady, and by halves when it is not.
 */
import { Effect } from "effect";
import { ask } from "../../internal/ask.ts";
import { noBlock } from "../../internal/noBlock.ts";
import type * as BlockId from "../../rpc/shapes/BlockId.ts";
import { getBlockByNumber } from "../../rpc/namespaces/eth/blocks.ts";

/** A block and its time, in Unix seconds. */
export interface Point {
  readonly number: bigint;
  readonly timestamp: bigint;
}

/** The time of a block. A node that gives another block than the one asked for has none. */
export const pointAt = Effect.fnUntraced(function* (at: BlockId.NumberOrTag) {
  const block = yield* ask(getBlockByNumber(at, false));
  if (block === null || block.number === null) return yield* Effect.fail(noBlock(at));
  if (typeof at === "bigint" && block.number !== at) return yield* Effect.fail(noBlock(at));
  const point: Point = { number: block.number, timestamp: block.timestamp };
  return point;
});

/**
 * The number of the last block made at `time` or before it, given an earlier block. None when that
 * block is a later one, and while the latest block is not past that time: a later one could still
 * be the last.
 */
export const lastBlockAt = Effect.fnUntraced(function* (time: bigint, from: Point) {
  if (time < from.timestamp) return undefined;
  let low = from;
  let high = yield* pointAt("latest");
  if (high.timestamp <= time) return undefined;
  for (let steady = true; high.number - low.number > 1n; steady = !steady) {
    const span = high.number - low.number;
    // `low` is not past the time and `high` is: the guess is below `high`
    const ahead = steady
      ? ((time - low.timestamp) * span) / (high.timestamp - low.timestamp)
      : span / 2n;
    const number = low.number + ahead;
    const [guess, next] = yield* Effect.all([pointAt(number), pointAt(number + 1n)], {
      concurrency: "unbounded",
    });
    if (guess.timestamp > time) high = guess;
    else if (next.timestamp > time) return guess.number;
    else low = next;
  }
  return low.number;
});
