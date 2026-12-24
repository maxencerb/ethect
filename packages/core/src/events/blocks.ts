/**
 * The blocks a watcher of events remembers, and what a new head of
 * `Block.watch` changes in them.
 *
 * A node says one of three things of a block that is remembered: it stands,
 * another one took its place, or the node has none at that height yet. The
 * last one says nothing of the chain, and is waited for.
 */
import { Duration, Effect, Schedule } from "effect";
import { byNumber, type Head } from "../chain/heads.ts";
import { TransportError } from "../errors/TransportError.ts";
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

/**
 * How long a node is given to get what another one behind the same URL has: a block, or its logs.
 * It is five blocks of Ethereum.
 */
export const patience = Duration.seconds(60);

/** When it is asked again meanwhile: after 250 ms, after 500 ms, then each second. */
const waiting = Schedule.min([
  Schedule.exponential("250 millis"),
  Schedule.spaced("1 second"),
]).pipe(Schedule.upTo({ duration: patience }));

/**
 * The block at a height. A node that has none there yet is asked again, for {@link patience}. None
 * when it never came.
 */
export const arrived = (number: bigint): Effect.Effect<Head | undefined, Error, Transport> =>
  Effect.repeat(byNumber(number), { while: (head) => head === undefined, schedule: waiting });

/** What a watcher fails with when a node never gets to a block that was read before. */
export const isBehind = (read: string): Effect.Effect<never, Error, Transport> =>
  Effect.flatMap(numberOf("latest"), (head) =>
    Effect.fail(
      new TransportError({
        reason: { _tag: "MalformedResponse", body: null },
        message: `The node is at block ${head}, and ${read}: it is behind, or it is another chain`,
      }),
    ),
  );

/**
 * What a node answers when it will never read a block, however long it is given: it does not have
 * the method, it could not read the request, or the block holds more logs than it gives. What is
 * not sure is left out. `InvalidInput` is "header not found", and `InvalidParams` was seen with
 * "requested block range is in the future".
 */
const forGood: ReadonlySet<string> = new Set([
  "MethodNotFound",
  "MethodNotSupported",
  "UnsupportedMethod",
  "ParseError",
  "InvalidRequest",
  "JsonRpcVersionNotSupported",
  "LimitExceeded",
]);

/** Whether a node that refused a block may read it in a moment: it may not have it yet. */
const mayHaveIt = (error: Error): boolean =>
  error._tag === "RpcError" && !forGood.has(error.reason._tag) && !refusesAll(error);

/**
 * What the read of one block by its hash gave, or `undefined` when the chain replaced the block:
 * the one that took its place comes with a next head.
 *
 * A block that is refused may not have reached the node that was asked: behind one URL there are
 * often several, and the one that showed the block is ahead of the others. While the block is
 * on the chain, or none is at its height, it is asked for again for {@link patience}. Then a block
 * that no node has is taken for replaced, and one that is there fails with the refusal.
 */
export const onChain = <A, R>(
  block: Block,
  read: Effect.Effect<A, Error, R>,
): Effect.Effect<A | undefined, Error, R | Transport> =>
  Effect.catchIf(read, mayHaveIt, (refusal) =>
    Effect.flatMap(arrived(block.number), (now) =>
      now?.hash === block.hash ? Effect.fail(refusal) : Effect.succeed(undefined),
    ),
  ).pipe(Effect.retry({ while: mayHaveIt, schedule: waiting }));

/** The blocks with one more, in order. A height that is remembered keeps the block it has. */
export const remember = (blocks: Blocks, block: Block): Blocks => {
  const after = blocks.findIndex((known) => known.number >= block.number);
  if (after === -1) return [...blocks, block];
  if (blocks[after]!.number === block.number) return blocks;
  return [...blocks.slice(0, after), block, ...blocks.slice(after)];
};

/**
 * The blocks that are still on the chain, up to the last one that is: each is asked for from
 * the last one back, until one still has its hash.
 */
export const standing = Effect.fnUntraced(function* <E, R>(
  known: Blocks,
  hashOf: (number: bigint) => Effect.Effect<Hash.Hash, E, R>,
): Effect.fn.Return<Blocks, E, R> {
  for (let last = known.length - 1; last >= 0; last--) {
    const { number, hash } = known[last]!;
    if ((yield* hashOf(number)) === hash) return known.slice(0, last + 1);
  }
  return [];
});

/** Where to read from when no block remembered stands: as far back as a reorg is followed, before the oldest. */
export const wellBefore = (oldest: Block): bigint => {
  const before = oldest.number - BigInt(remembered);
  return before < 0n ? 0n : before;
};

/** What a head leaves of the blocks remembered. */
export interface Settled {
  /** Those that are still on the chain. */
  readonly standing: Blocks;
  /** The height from which the chain replaced what was remembered. None when it all stands. */
  readonly replacedFrom: bigint | undefined;
}

/**
 * What a head of `Block.watch` leaves of the heads that came before it.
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
  const stands =
    parent !== -1
      ? known.slice(0, parent + 1)
      : yield* standing(known, (number) =>
          Effect.flatMap(arrived(number), (block) =>
            block === undefined
              ? isBehind(`block ${number} was read before`)
              : Effect.succeed(block.hash),
          ),
        );
  const last = stands.at(-1);
  return {
    standing: stands,
    replacedFrom:
      stands.length === known.length
        ? undefined
        : last === undefined
          ? wellBefore(known[0]!)
          : last.number + 1n,
  };
});
