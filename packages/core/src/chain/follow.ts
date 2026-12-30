/**
 * How the blocks a watcher has seen are brought up to a new head of the chain: the blocks in
 * between are read, and after a reorg the new blocks, from where the chain left the old ones.
 *
 * What a watcher can rely on is one rule. A block whose parent was given follows it, or starts
 * a reorg from it. A block whose parent was never given means the chain started over: the
 * reorg was deeper, or the head further ahead, than what is remembered.
 */
import { Effect, Predicate, Schedule } from "effect";
import type { Error, Transport } from "../transport/service.ts";
import { byHash, byNumber, type Head } from "./heads.ts";

/** The latest blocks seen, oldest first: each one follows the one before it. */
export type Chain = ReadonlyArray<Head>;

/**
 * How many blocks are remembered. A reorg is walked back that far, and a head is walked up to
 * when it is that far ahead: no further either way.
 */
export const remembered = 256;

/** How many blocks one step reads when the head is far: they are asked for together. */
const stretch = 16;

/** When a node that does not have the parent of a head is asked again: it is a moment behind. */
const soon = Schedule.max([Schedule.exponential("250 millis"), Schedule.recurs(3)]);

/**
 * The block that a block follows. Behind one URL there are often several nodes, and the one that is
 * asked may not have it yet. One that gives no block by a hash it did not mine on may give it by its
 * number.
 *
 * It is lower than its child, or the way back would have no end. How much lower is not said: a chain
 * may have no block at a height, as Filecoin has none for a round that nobody won.
 */
const parentOf = ({ number, parentHash }: Head) =>
  Effect.gen(function* () {
    const parent = (yield* byHash(parentHash)) ?? (yield* byNumber(number - 1n));
    return parent?.hash === parentHash && parent.number < number ? parent : undefined;
  }).pipe(Effect.repeat({ while: Predicate.isUndefined, schedule: soon }));

/** The heights after `last` and before `tip`, a stretch of them at most. */
const heightsBetween = (last: Head, tip: Head): ReadonlyArray<bigint> =>
  Array.from(
    { length: Math.max(0, Math.min(stretch, Number(tip.number - last.number) - 1)) },
    (_, index) => last.number + 1n + BigInt(index),
  );

/**
 * Whether a block is one that another follows, a stretch further on at most. A node that has nothing
 * at the height of a block that was seen is behind, or it is on another chain, which is shorter.
 */
const isBefore = Effect.fnUntraced(function* (tip: Head, seen: Head) {
  if (seen.number - tip.number > stretch) return false;
  let block: Head | undefined = seen;
  while (block !== undefined && block.number - 1n > tip.number) block = yield* parentOf(block);
  return block?.parentHash === tip.hash;
});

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
 * - A tip further ahead than what is remembered, or a reorg deeper than that, starts the chain
 *   over: nothing in between is asked for, and the first new block follows a block that was
 *   not seen. A process that slept through a hundred thousand blocks does not read them.
 * - A tip whose parent no node gives, after it was asked for again, is nothing new: the next head
 *   says more. Were it given, the blocks before it would be missed. Once the head is a stretch
 *   ahead, the chain starts over: nobody will give that parent.
 * - A tip below everything remembered: the oldest block remembered is asked for by its number.
 *   While the node still has it, the tip is an older block of the same chain, and nothing new. So
 *   it is when the node has none there yet, and what was seen follows the tip.
 */
export const advance = Effect.fnUntraced(function* (
  chain: Chain,
  tip: Head,
): Effect.fn.Return<readonly [Chain, ReadonlyArray<Head>], Error, Transport> {
  const [oldest] = chain;
  const last = chain.at(-1);
  if (oldest === undefined || last === undefined) return [[tip], [tip]];
  if (chain.some((head) => head.hash === tip.hash)) return [chain, []];
  if (tip.number - last.number > remembered) return [[tip], [tip]];
  // A head below everything remembered is nothing new while what is remembered stands: a block
  // the node pushed before it was read, or one the chain left behind.
  if (tip.number < oldest.number) {
    const now = yield* byNumber(oldest.number);
    if (now === undefined ? yield* isBefore(tip, oldest) : now.hash === oldest.hash) {
      return [chain, []];
    }
  }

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
      // no block follows one that is as high as it is
      if (chain[ancestor]!.number >= first.number) return [chain, []];
      return [[...chain.slice(0, ancestor + 1), ...fresh].slice(-remembered), fresh];
    }
    // A parent at the height of the oldest block remembered, and not it, is past the memory.
    if (first.number - 1n <= oldest.number) return [fresh.slice(-remembered), fresh];
    const between = byParent.get(parentHash);
    const parent =
      between !== undefined && between.number < first.number ? between : yield* parentOf(first);
    if (parent === undefined) {
      return tip.number - last.number > stretch ? [fresh.slice(-remembered), fresh] : [chain, []];
    }
    first = parent;
  }
});
