/**
 * The blocks a watcher of events remembers, and what a new head of
 * `Block.watch` changes in them.
 */
import { Effect, Schedule } from "effect";
import { byNumber, type Head } from "../chain/heads.ts";
import { ask } from "../internal/ask.ts";
import { noBlock } from "../internal/noBlock.ts";
import type * as Hash from "../primitives/Hash.ts";
import { getBlockByHash, getBlockByNumber } from "../rpc/namespaces/eth/blocks.ts";
import type * as BlockId from "../rpc/shapes/BlockId.ts";
import { refusesAll } from "../transport/failures.ts";
import type { Error, Transport } from "../transport/service.ts";

/** What is remembered of a block. */
export interface Block {
  readonly number: bigint;
  readonly hash: Hash.Hash;
}

/** Blocks remembered, oldest first. */
export type Blocks = ReadonlyArray<Block>;

/** How many blocks are remembered: a reorg is followed that far back, and no further. */
export const remembered = 64;

/**
 * The number of a block. One named by a tag or by its hash is read:
 * `eth_getBlockByNumber` or `eth_getBlockByHash`.
 */
export const numberOf = (block: BlockId.BlockId): Effect.Effect<bigint, Error, Transport> => {
  if (typeof block === "bigint") return Effect.succeed(block);
  if (typeof block === "object" && "blockNumber" in block) return Effect.succeed(block.blockNumber);
  const read =
    typeof block === "object"
      ? getBlockByHash(block.blockHash, false)
      : getBlockByNumber(block, false);
  return Effect.flatMap(ask(read), (found) =>
    found === null || found.number === null
      ? Effect.fail(noBlock(block))
      : Effect.succeed(found.number),
  );
};

/** A block as a request for logs names an end of its range: one named by an object is read for its number. */
export const bound = (
  block: BlockId.BlockId | undefined,
): Effect.Effect<bigint | BlockId.Tag | undefined, Error, Transport> =>
  typeof block === "object" ? numberOf(block) : Effect.succeed(block);

/** The hash of the block at a height: `eth_getBlockByNumber`. */
export const hashAt = (number: bigint): Effect.Effect<Hash.Hash, Error, Transport> =>
  Effect.flatMap(byNumber(number), (head) =>
    head === undefined ? Effect.fail(noBlock(number)) : Effect.succeed(head.hash),
  );

/** How long a node is given to get a block that another one already has: 250 ms, 500 ms, 1 s. */
const arrival = Schedule.max([Schedule.exponential("250 millis"), Schedule.recurs(3)]);

/**
 * What the read of one block by its hash gave, or `undefined` when the node refused it and no
 * longer has that block at its height: the chain replaced it, and the block that took its
 * place comes with a next head.
 *
 * A block that is on the chain and is refused may not have reached the node that was asked:
 * behind one URL there are often several, and the one that showed the block is ahead of the
 * others. It is asked for again, for about two seconds. A refusal that no block changes, and
 * one that lasts, is the failure.
 */
export const onChain = <A, R>(
  block: Block,
  read: Effect.Effect<A, Error, R>,
): Effect.Effect<A | undefined, Error, R | Transport> =>
  Effect.catchTag(read, "RpcError", (refusal) =>
    Effect.flatMap(byNumber(block.number), (now) =>
      now?.hash === block.hash ? Effect.fail(refusal) : Effect.succeed(undefined),
    ),
  ).pipe(
    Effect.retry({
      while: (error) =>
        error._tag === "RpcError" && error.reason._tag !== "LimitExceeded" && !refusesAll(error),
      schedule: arrival,
    }),
  );

/** The blocks with one more, in order. A height that is remembered keeps the block it has. */
export const remember = (blocks: Blocks, block: Block): Blocks => {
  const after = blocks.findIndex((known) => known.number >= block.number);
  if (after === -1) return [...blocks, block];
  if (blocks[after]!.number === block.number) return blocks;
  return [...blocks.slice(0, after), block, ...blocks.slice(after)];
};

/** What a head leaves of the blocks remembered. */
export interface Settled {
  /** Those that are still on the chain. */
  readonly standing: Blocks;
  /** The height from which the chain replaced what was remembered. None when it all stands. */
  readonly replacedFrom: bigint | undefined;
}

/**
 * Where the chain replaced what was remembered, when the first `standing` blocks still stand:
 * after the last of them. When none stands, nothing says how far back it goes: as far as a
 * reorg is followed, before the oldest block remembered.
 */
const settled = (known: Blocks, standing: number): Settled => {
  const before = known[0]!.number - BigInt(remembered - 1);
  return {
    standing: known.slice(0, standing),
    replacedFrom:
      standing === known.length
        ? undefined
        : standing === 0
          ? before < 0n
            ? 0n
            : before
          : known[standing - 1]!.number + 1n,
  };
};

/**
 * What a head of `Block.watch` leaves of the blocks remembered.
 *
 * - Its parent is one of them: the blocks after the parent were replaced. That
 *   is none when it follows the last one.
 * - Its parent was never given: the stream of blocks started over, and says
 *   nothing of what it gave before. Each block remembered is asked for by its
 *   number, from the last one back, until one still has its hash.
 */
export const settle = Effect.fnUntraced(function* (
  known: Blocks,
  head: Head,
): Effect.fn.Return<Settled, Error, Transport> {
  // nothing is remembered, or the head is: nothing changes
  if (known.length === 0 || known.some((block) => block.hash === head.hash)) {
    return { standing: known, replacedFrom: undefined };
  }
  const parent = known.findLastIndex((block) => block.hash === head.parentHash);
  if (parent !== -1) return settled(known, parent + 1);
  for (let last = known.length - 1; last >= 0; last--) {
    const block = known[last]!;
    if ((yield* byNumber(block.number))?.hash === block.hash) return settled(known, last + 1);
  }
  return settled(known, 0);
});
