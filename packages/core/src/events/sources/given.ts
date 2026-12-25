/**
 * What a source remembers of the logs it gave: which ones, so that none is given twice, and up
 * to which block, so that the next reading goes on from there and takes back what the chain
 * replaced meanwhile.
 */
import { Effect, Fiber, Stream } from "effect";
import * as Block from "../../chain/Block.ts";
import { again } from "../../chain/retry.ts";
import { smaller } from "../../internal/bigint.ts";
import type * as Log from "../../rpc/shapes/chain/Log.ts";
import type { Error, Transport } from "../../transport/service.ts";
import {
  arrived,
  type Block as Known,
  type Blocks,
  isBehind,
  numberOf,
  remembered,
  waiting,
} from "../blocks.ts";
import { keyOf } from "../criteria.ts";
import * as Pace from "../range.ts";
import {
  type Failure,
  type Logs,
  near,
  type Options,
  type Range,
  reading,
  recent,
} from "../reading.ts";
import type { Asked, Source } from "../Source.ts";

/** Blocks that were read once more: with it, the reading that went on from these ends is over. */
interface Again extends Logs {
  readonly over: Blocks;
}

/** What a source is told: a log by the node, or a range that was read. */
export type Told = Log.Log | Range | Again;

/** What a source remembers of the logs it gave. */
export interface Given {
  /**
   * The ends a reading goes on from. Until it is over, a log the node tells says nothing of the
   * blocks before it.
   */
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
  /** The lowest block with a log that was given and that is not in these. */
  readonly lacked: (range: Logs) => Known | undefined;
  /** The lowest block with a log that the reading under way took back. */
  readonly lowest: () => bigint | undefined;
  /** The logs of the blocks before this one were given, and are forgotten: none is taken back. */
  readonly floor: () => bigint;
  /** How wide a range the node accepts, as the last reading learned it. */
  readonly node: { pace: Pace.Pace | undefined };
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
  /** The ends a reading that is over goes on from: those of the last ranges. */
  let read: Blocks = [];
  /** The last block that was read well before the head: no node was behind it. */
  let deep = fromBlock - 1n;
  /**
   * Where the reading under way started, and the logs it took back: a node may tell of them only
   * then.
   */
  let under: Blocks | undefined;
  const gone = new Map<string, bigint>();

  const reach = (number: bigint) => {
    done = number;
    // not at every block: every log that is held is looked at
    if (done - BigInt(recent + remembered) < floor) return;
    floor = done - BigInt(recent);
    gone.clear();
    for (const [key, { block }] of held) if (block.number < floor) held.delete(key);
  };

  /** A log with its key and its block. None for a log that is in no block. */
  const placed = (log: Log.Log): readonly (readonly [string, Held])[] => {
    const { blockHash: hash, blockNumber: number, logIndex } = log;
    if (hash === null || number === null || logIndex === null) return [];
    return [[keyOf(log), { log, block: { number, hash } }]];
  };

  const told = (log: Log.Log) =>
    placed(log).flatMap(([key, item]) => {
      if (log.removed === true ? !held.delete(key) : held.has(key) || gone.has(key)) return [];
      // before the first block asked for, or given and forgotten
      if (item.block.number < floor) return [];
      if (log.removed !== true) held.set(key, item);
      // the logs of a block come together: those of the blocks before it were all given
      if (under === undefined) reach(item.block.number - 1n);
      return [log];
    });

  /** The logs that were given of the blocks from this one on, and that are not in these. */
  const absentFrom = (first: bigint, logs: ReadonlyMap<string, Held>) =>
    [...held].filter(([key, { block }]) => block.number >= first && !logs.has(key));

  const ranged = (range: Range | Again) => {
    const now = new Map(range.logs.flatMap(placed));
    const absent = absentFrom(range.fromBlock, now);
    // A block after the range is not known to be gone, unless one before it is: at the head, the
    // node has told nothing of a block after it.
    const isIn = ([, { block }]: (typeof absent)[number]) => block.number <= range.toBlock;
    const isLast = !("over" in range) && range.head === range.toBlock;
    const lost = isLast && absent.some(isIn) ? absent : absent.filter(isIn);
    for (const [key, { block }] of lost) {
      held.delete(key);
      gone.set(key, block.number);
    }
    const fresh = [...now].filter(([key, { block }]) => block.number >= floor && !held.has(key));
    for (const [key, item] of fresh) held.set(key, item);
    if (!("over" in range)) {
      read = range.ends;
      if (range.head - range.toBlock >= near) deep = range.toBlock;
    } else if (range.over === under) {
      under = undefined;
      gone.clear();
    }
    reach(range.toBlock);
    return [
      ...lost.map(([, { log }]): Log.Log => ({ ...log, removed: true })),
      ...fresh.map(([, { log }]) => log),
    ];
  };

  return {
    ends: () => {
      // a reading that was not over leaves the blocks at its end to be read again
      const unsure = done - near;
      const sure = under === undefined ? done : unsure > deep ? unsure : deep;
      const blocks = [...read, ...[...held.values()].map(({ block }) => block)];
      const known = blocks.filter(({ number }) => number <= sure);
      under = [...new Map(known.map((block) => [block.hash, block])).values()];
      gone.clear();
      return under;
    },
    take: (what) => ("logs" in what ? ranged(what) : told(what)),
    lacked: ({ fromBlock: first, toBlock, logs }) =>
      absentFrom(first, new Map(logs.flatMap(placed)))
        .map(([, { block }]) => block)
        .filter(({ number }) => number <= toBlock)
        .reduce<Known | undefined>(
          (lowest, block) => (lowest && lowest.number <= block.number ? lowest : block),
          undefined,
        ),
    floor: () => floor,
    node: { pace: undefined },
    lowest: () => [...gone.values()].reduce<bigint | undefined>((a, b) => smaller(b, a), undefined),
  };
};

/** The words a failure of a watcher has for the blocks it read. */
const names = {
  last: "the last block read is",
  all: "None of the last blocks read is on this chain any more: it is another chain, or a reorg deeper than is followed. The events given before them may be wrong too: forget them, and start again",
};

/** Reads the logs a source is asked for, in ranges. */
const ranges = (
  { fromBlock, ...criteria }: Asked,
  options: Partial<Options> = {},
): Stream.Stream<Range, Failure, Transport> =>
  Stream.unwrap(
    Effect.map(Pace.Most, (most) =>
      reading(criteria, { fromBlock, after: [], most, names, ...options }),
    ),
  );

/**
 * Reads a range by number until it holds the logs that were given and whose block stands: a node
 * that is late gives less. When the lowest block that is lacked was replaced, so were all after it.
 */
const whole =
  (given: Given) =>
  (read: Effect.Effect<Logs, Error, Transport>): typeof read =>
    Effect.flatMap(read, (range) => {
      const block = given.lacked(range);
      if (block === undefined) return Effect.succeed({ range, late: undefined });
      return Effect.map(arrived(block.number), (now) => ({
        range,
        late: now?.hash === block.hash ? block : undefined,
      }));
    }).pipe(
      Effect.repeat({ while: ({ late }) => late !== undefined, schedule: waiting }),
      Effect.flatMap(({ range, late }) =>
        late === undefined
          ? Effect.succeed(range)
          : isBehind(`it does not give the logs of block ${late.number} any more`),
      ),
    );

/** The ranges after what was given, past then live. */
export const read = (asked: Asked, given: Given): Stream.Stream<Told, Failure, Transport> =>
  Stream.suspend(() =>
    ranges(asked, {
      after: given.ends(),
      whole: whole(given),
      floor: given.floor,
      node: given.node,
    }),
  );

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
): Stream.Stream<Told, E | Failure, R | Transport> =>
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
      const again = Effect.gen(function* () {
        yield* Fiber.join(isDeep);
        // what a reorg took back further down may have come back since
        const from = smaller(fromBlock, given.lowest());
        const read = Effect.map(Pace.between(criteria, from, toBlock), (logs) => ({
          fromBlock: from,
          toBlock,
          logs,
        }));
        return { ...(yield* whole(given)(read)), over: after };
      });
      return Stream.concat(
        ranges(asked, {
          after,
          toBlock: head,
          whole: whole(given),
          floor: given.floor,
          node: given.node,
        }),
        Stream.merge(Stream.fromEffect(again), node),
      );
    }),
  );

/**
 * A source, from what it is told of. With `Block.Retry`, it is told again after a node that failed:
 * what is remembered of the logs says where to go on from, and none is given twice.
 */
export const source = (
  told: (asked: Asked, given: Given) => Stream.Stream<Told, Failure, Transport>,
): Source => ({
  logs: (asked) =>
    Stream.suspend(() => {
      const given = from(asked.fromBlock);
      return again(told(asked, given)).pipe(Stream.map(given.take), Stream.flattenIterable);
    }),
});
