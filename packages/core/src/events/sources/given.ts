/**
 * What a source remembers of the logs it gave: which ones, so that none is given twice, and up
 * to which block, so that the next reading goes on from there and takes back what the chain
 * replaced meanwhile.
 */
import { Effect, Fiber, Stream } from "effect";
import * as Block from "../../chain/Block.ts";
import type * as Log from "../../rpc/shapes/chain/Log.ts";
import type { Error, Transport } from "../../transport/service.ts";
import { type Block as Known, type Blocks, numberOf, remembered } from "../blocks.ts";
import * as Pace from "../range.ts";
import { near, type Options, type Range, reading, recent } from "../reading.ts";
import type { Asked } from "../Source.ts";

/** Blocks that were read once more: with it, the reading that went on from these ends is over. */
interface Again extends Pick<Range, "fromBlock" | "toBlock" | "logs"> {
  readonly over: Blocks;
}

/** What a source is told: a log by the node, or a range that was read. */
export type Told = Log.Log | Range | Again;

/** What a source remembers of the logs it gave. */
export interface Given {
  /** The ends a reading goes on from. Until it is over, a log the node tells says nothing of the blocks before it. */
  readonly ends: () => Blocks;
  /**
   * The logs to give for what the source was told, each one once.
   *
   * - A log the node tells is given unless it was. One it takes back (`removed`) is given when
   *   the log itself was, and so is the same log when it comes back.
   * - A range says what its blocks hold: what was given of them and is not there any more is
   *   given again, as `removed`, oldest first, then what is new.
   */
  readonly take: (told: Told) => ReadonlyArray<Log.Log>;
}

/** A log that was given, with the block it is in. */
interface Held {
  readonly log: Log.Log;
  readonly block: Known;
}

/** The memory of a source that is asked for the logs from `fromBlock` on. */
export const from = (fromBlock: bigint): Given => {
  /** The logs given, of the latest blocks: as far back as `Block.watch` follows a reorg. */
  const held = new Map<string, Held>();
  /** The logs of the blocks before this one were given, and are forgotten. */
  let floor = fromBlock;
  /** Every log up to this block was given. */
  let done = fromBlock - 1n;
  /** The ends of the last ranges that were read. */
  let read: Blocks = [];
  /** Where the reading under way started, and the logs it took back: a node may tell of them only then. */
  let under: Blocks | undefined;
  const gone = new Set<string>();

  const reach = (block: bigint) => {
    done = block;
    // not at every block: every log that is held is looked at
    if (done - BigInt(recent + remembered) < floor) return;
    floor = done - BigInt(recent);
    gone.clear();
    for (const [key, { block }] of held) if (block.number < floor) held.delete(key);
  };

  /** A log with its key and its block. None for a log that is in no block, or before the first one asked for. */
  const placed = (log: Log.Log): readonly (readonly [string, Held])[] => {
    const { blockHash: hash, blockNumber: number, logIndex } = log;
    if (hash === null || number === null || logIndex === null || number < fromBlock) return [];
    return [[`${hash}:${logIndex}`, { log, block: { number, hash } }]];
  };

  const told = (log: Log.Log) =>
    placed(log).flatMap(([key, item]) => {
      if (log.removed === true ? !held.delete(key) : held.has(key) || gone.has(key)) return [];
      if (log.removed !== true) held.set(key, item);
      // the logs of a block come together: those of the blocks before it were all given
      if (under === undefined) reach(item.block.number - 1n);
      return [log];
    });

  const ranged = ({ fromBlock: from, toBlock, logs, ...range }: Range | Again) => {
    const now = new Map(logs.flatMap(placed));
    const absent = [...held].filter(([key, { block }]) => block.number >= from && !now.has(key));
    // A block after the range is not known to be gone, unless one before it is: at the head, the
    // node has told nothing of a block after it.
    const isIn = ([, { block }]: (typeof absent)[number]) => block.number <= toBlock;
    const isLast = "head" in range && range.head === toBlock;
    const lost = isLast && absent.some(isIn) ? absent : absent.filter(isIn);
    for (const [key] of lost) {
      held.delete(key);
      gone.add(key);
    }
    const fresh = [...now].filter(([key, { block }]) => block.number >= floor && !held.has(key));
    for (const [key, item] of fresh) held.set(key, item);
    if ("hash" in range) {
      const end = { number: toBlock, hash: range.hash };
      read = [...read.filter(({ number }) => number < from), end].slice(-remembered);
    } else if (range.over === under) {
      under = undefined;
      gone.clear();
    }
    reach(toBlock);
    return [
      ...lost.map(([, { log }]): Log.Log => ({ ...log, removed: true })),
      ...fresh.map(([, { log }]) => log),
    ];
  };

  return {
    ends: () => {
      // a reading that was not over leaves the blocks at its end to be read again
      const sure = under === undefined ? done : done - near;
      const blocks = [...read, ...[...held.values()].map(({ block }) => block)];
      const known = blocks.filter(({ number }) => number <= sure);
      under = [...new Map(known.map((block) => [block.hash, block])).values()];
      gone.clear();
      return under;
    },
    take: (what) => ("logs" in what ? ranged(what) : told(what)),
  };
};

/** The words a failure of a watcher has for the blocks it read. */
const names = {
  last: "the last block read is",
  all: "blocks read is on this chain any more: it is another chain, or a reorg deeper than is followed. The events given before them may be wrong too",
};

/** Reads the logs a source is asked for, in ranges. */
const ranges = (
  { fromBlock, ...criteria }: Asked,
  options: Partial<Options> = {},
): Stream.Stream<Range, Error, Transport> =>
  Stream.unwrap(
    Effect.map(Pace.Most, (most) =>
      reading(criteria, { fromBlock, after: [], most, names, ...options }),
    ),
  );

/** The ranges after what was given, past then live. */
export const read = (asked: Asked, given: Given): Stream.Stream<Told, Error, Transport> =>
  Stream.suspend(() => ranges(asked, { after: given.ends() }));

/**
 * What a node tells from now on, after what it did not tell: the ranges up to the head are read
 * first.
 *
 * The node that tells may be a few blocks ahead of the one that is read, or behind it. It does
 * not tell of a block it had already, nor that one it never had was replaced. So the blocks on
 * both sides of that head are read once more, when every node has them.
 */
export const readThen = <E, R>(
  asked: Asked,
  given: Given,
  node: Stream.Stream<Log.Log, E, R>,
): Stream.Stream<Told, E | Error, R | Transport> =>
  Stream.unwrap(
    Effect.gen(function* () {
      const { fromBlock: first, ...criteria } = asked;
      const head = yield* numberOf("latest");
      const after = given.ends();
      const toBlock = head + near;
      const back = head - near + 1n;
      const fromBlock = back > first ? back : first < toBlock ? first : toBlock;
      // it watches from now on, so that the blocks are not watched twice
      const isDeep = yield* Block.watch.pipe(
        Stream.filter(({ number }) => number >= toBlock + near),
        Stream.runHead,
        Effect.forkScoped,
      );
      const again = Effect.map(
        Effect.andThen(Fiber.join(isDeep), Pace.between(criteria, fromBlock, toBlock)),
        (logs): Again => ({ fromBlock, toBlock, logs, over: after }),
      );
      return Stream.concat(
        ranges(asked, { after, toBlock: head }),
        Stream.merge(Stream.fromEffect(again), node),
      );
    }),
  );

/** The logs to give for all a source is told. */
export const each = <E, R>(told: Stream.Stream<Told, E, R>, given: Given) =>
  told.pipe(Stream.map(given.take), Stream.flattenIterable);
