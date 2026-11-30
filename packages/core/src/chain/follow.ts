/**
 * How the blocks a watcher has seen are brought up to a new head of the chain: the blocks in
 * between are read, and after a reorg the new blocks, from where the chain left the old ones.
 */
import { Effect, Predicate } from "effect";
import type { Error, Transport } from "../transport/service.ts";
import { byHash, byNumber, type Head } from "./heads.ts";

/** The latest blocks seen, oldest first: each one follows the one before it. */
export type Chain = ReadonlyArray<Head>;

/** How many blocks are remembered. A reorg is walked back that far, and no further. */
const remembered = 256;

/** How many blocks one step reads when the head is far: they are asked for together. */
const stretch = 16;

/** The heights after `last` and before `tip`, a stretch of them at most. */
const heightsBetween = (last: Head, tip: Head): ReadonlyArray<bigint> =>
  Array.from(
    { length: Math.max(0, Math.min(stretch, Number(tip.number - last.number) - 1)) },
    (_, index) => last.number + 1n + BigInt(index),
  );

/**
 * One step from the blocks seen towards `tip`. Gives the chain after the step, and the blocks
 * that are new in it, in order: each follows the one before, and the first follows a block that
 * was seen.
 *
 * - A tip that follows the last block seen is the one new block.
 * - A tip further ahead: the blocks in between are read first, a stretch at a time. The step
 *   then ends before the tip, and the next one goes on from there.
 * - A tip, or a block before it, that follows another block than the one seen at its height is
 *   a reorg: its parents are read back to a block that was seen, and what came after that
 *   block is forgotten.
 * - A reorg deeper than what is remembered starts the chain over: the first new block then
 *   follows a block that was not seen.
 */
export const advance = Effect.fnUntraced(function* (
  chain: Chain,
  tip: Head,
): Effect.fn.Return<readonly [Chain, ReadonlyArray<Head>], Error, Transport> {
  const [oldest] = chain;
  const last = chain.at(-1);
  if (oldest === undefined || last === undefined) return [[tip], [tip]];
  if (chain.some((head) => head.hash === tip.hash)) return [chain, []];

  const heights = heightsBetween(last, tip);
  const read = (yield* Effect.forEach(heights, byNumber, { concurrency: "unbounded" })).filter(
    Predicate.isNotUndefined,
  );
  // With more blocks in between than a stretch, this step stops at the last one it read.
  const top = Number(tip.number - last.number) - 1 > stretch ? read.at(-1) : tip;
  if (top === undefined) return [chain, []];

  // By number a node gives the blocks of its chain as it is now, which after a reorg may not
  // be the parents of `top`: a parent is taken from them by its hash, and asked for otherwise.
  const byParent = new Map(read.map((head) => [head.hash, head]));
  const fresh = [top];
  for (let first = top; ; fresh.unshift(first)) {
    const { parentHash } = first;
    const ancestor = chain.findLastIndex((head) => head.hash === parentHash);
    if (ancestor !== -1) {
      return [[...chain.slice(0, ancestor + 1), ...fresh].slice(-remembered), fresh];
    }
    // A parent at the height of the oldest block remembered, and not it, is past the memory.
    const parent =
      first.number - 1n > oldest.number
        ? (byParent.get(parentHash) ?? (yield* byHash(parentHash)))
        : undefined;
    if (parent === undefined) return [fresh.slice(-remembered), fresh];
    first = parent;
  }
});
