/**
 * The logs of a chain, one range of blocks at a time, past then live: what `Ev.pages` gives, and
 * what `Ev.watch` reads.
 */
import { Cause, Effect, identity, Order, Queue, Stream } from "effect";
import * as Block from "../chain/Block.ts";
import { remembered as followed } from "../chain/follow.ts";
import { byNumber } from "../chain/heads.ts";
import { again } from "../chain/retry.ts";
import { TransportError } from "../errors/TransportError.ts";
import { ask } from "../internal/ask.ts";
import { smaller } from "../internal/bigint.ts";
import { noBlock } from "../internal/noBlock.ts";
import type * as Hash from "../primitives/Hash.ts";
import { getBlockByNumber } from "../rpc/namespaces/eth/blocks.ts";
import type * as BlockId from "../rpc/shapes/BlockId.ts";
import { refusesAll } from "../transport/failures.ts";
import type { Error, Transport } from "../transport/service.ts";
import {
  arrived,
  type Block as Known,
  type Blocks,
  isBehind,
  numberOf,
  onChain,
  remembered,
  standing,
  wellBefore,
} from "./blocks.ts";
import { type Criteria, logsIn } from "./criteria.ts";
import { EvReplaced } from "./errors.ts";
import * as Pace from "./range.ts";

/**
 * How many blocks next to the head are read one by one, by their hash. A range is read by
 * number, and a node that is a little behind answers it with the logs it has, and no error. One
 * that is late to a reorg gives those of the chain of before: they are as many as such a node is
 * behind, plus how deep the reorg was.
 *
 * For as many blocks after a reorg, all that is remembered is read by its hash.
 */
export const near = 16n;

/**
 * How many of the latest blocks are remembered, as `Block.watch` does: a reorg is that deep at
 * most.
 */
export const recent = followed;

/**
 * How many blocks follow a block that is deep enough: a whole number, and none for what is no
 * number of blocks. No block is ever infinitely deep.
 */
const depthOf = (confirmations: number) =>
  confirmations > 0 ? BigInt(Math.floor(Math.min(confirmations, Number.MAX_SAFE_INTEGER))) : 0n;

/**
 * The number of the block a node gives for a tag. Not every chain has one. A node that gives none
 * after one was known has just started: that one stays.
 */
const taggedBy = (
  tag: "safe" | "finalized",
  known: bigint | undefined,
): Effect.Effect<bigint, Error, Transport> => {
  const none = (cause?: Error) =>
    known !== undefined
      ? Effect.succeed(known)
      : Effect.fail(
          new TransportError({
            reason: { _tag: "MalformedResponse", body: null },
            message: `The node gives no "${tag}" block${cause === undefined ? "" : ` (${cause.message})`}: its chain may have none. Give confirmations as a number of blocks`,
            cause,
          }),
        );
  return Effect.matchEffect(ask(getBlockByNumber(tag, false)), {
    onFailure: (error) =>
      error._tag === "RpcError" && !refusesAll(error) ? none(error) : Effect.fail(error),
    onSuccess: (block) =>
      block === null || block.number === null ? none() : Effect.succeed(block.number),
  });
};

/** What a reading fails with. */
export type Failure = Error | EvReplaced;

/** Where to start, and how to read. */
export interface Options {
  readonly fromBlock?: BlockId.BlockId | undefined;
  readonly toBlock?: bigint | undefined;
  readonly confirmations?: number | "safe" | "finalized" | undefined;
  /** The most blocks one request asks for. */
  readonly most: bigint | undefined;
  /**
   * The ends of ranges that were read already, in any order. Where two end at one height, the
   * chain has one of them at most, and both are kept until it is asked.
   */
  readonly after: Blocks;
  /**
   * Reads a range by number until it holds what is known to be in it: a node that is late gives
   * less.
   */
  readonly whole?: ((read: Effect.Effect<Logs, Error, Transport>) => typeof read) | undefined;
  /**
   * The first block that can still be answered for: a reorg that replaced one before it fails. All
   * of them, for a program that saves the ranges.
   */
  readonly floor?: (() => bigint) | undefined;
  /** What was learned of the node, for a program that reads it more than once. */
  readonly node?: { pace: Pace.Pace | undefined };
  /** What such an end is called in a failure. */
  readonly names: { readonly last: string; readonly all: string };
}

/** The logs of a range of blocks. */
export interface Logs {
  readonly fromBlock: bigint;
  readonly toBlock: bigint;
  readonly logs: Read["logs"];
}

/** The logs of a range of blocks, with where it ends. */
export interface Range extends Logs {
  /** The hash of `toBlock`. */
  readonly hash: Hash.Hash;
  /** Whether it starts at or before a block that was read already. */
  readonly replaces: boolean;
  /** The latest block when the range was read, or the one of the tag in `confirmations`. */
  readonly head: bigint;
  /** Where to go on from: the ends of the last ranges, this one included. */
  readonly ends: Blocks;
}

/**
 * The ends that are remembered: as many as a reorg is followed. The oldest is always one of them.
 * It is the first block of all, and says whether this is still the same chain.
 */
const kept = (ends: Blocks): Blocks =>
  ends.length <= remembered ? ends : [ends[0]!, ...ends.slice(1 - remembered)];

/** Blocks in the order of their heights. */
export const inOrder = (blocks: Blocks): Blocks =>
  blocks.toSorted(Order.mapInput(Order.BigInt, ({ number }) => number));

/** What was read of some blocks: their logs, the hash of the last one, and the first one. */
interface Read {
  readonly logs: Effect.Success<ReturnType<typeof logsIn>>;
  readonly hash: Hash.Hash;
  /** Asked for when no range comes before. */
  readonly first?: Known | undefined;
}

/**
 * Past then live, one range of blocks at a time. A range with no log is given too.
 *
 * - A range is tied to the one before it by a hash: its first block follows the last block of
 *   that one. Where it does not, the ranges go back to the last one that is still on the chain.
 * - The past comes in ranges as wide as the node accepts. The blocks next to the head are read
 *   by their hash: up to 16 are one range.
 * - The blocks that come while a range is read, or while the program saves it, are read with
 *   what is left: a program that is late is given wider ranges, and not more.
 * - With `Block.Retry`, it goes on after a node that failed: after the last range it gave.
 */
export const reading = (
  criteria: Criteria | undefined,
  {
    fromBlock,
    toBlock,
    confirmations = 0,
    most,
    after,
    whole = identity,
    floor,
    node,
    names,
  }: Options,
): Stream.Stream<Range, Failure, Transport> =>
  Stream.suspend(() => {
    const tag = typeof confirmations === "string" ? confirmations : undefined;
    const depth = typeof confirmations === "string" ? 0n : depthOf(confirmations);

    // What it goes on from when a node failed, and all of this runs again:
    let pace = node?.pace ?? Pace.starting(most);
    /** Where the last pages end. The next one starts after the last of them. */
    let ends = kept(inOrder(after));
    /** The last block of what was given: with a page from a block up to it on, that is over. */
    let covered = ends.at(-1)?.number;
    /**
     * Where the next page starts when there is no end to follow, and the first block of all. Asked
     * for once: a tag, or the latest block, is another one later.
     */
    let start = 0n;
    let first = 0n;
    let hasBegun = false;
    /** The block that has the tag. */
    let tagged: bigint | undefined;
    /** The number of the head before the last reorg, or after it when that is higher. */
    let replacedAt: bigint | undefined;

    /** The width that the next range is asked for with. */
    const paceIs = (next: Pace.Pace) => {
      pace = next;
      if (node !== undefined) node.pace = next;
    };

    const once = Effect.gen(function* () {
      /** None of the ends is on the chain, and nothing says how far back it is another one. */
      const allReplaced = () => new EvReplaced({ message: names.all });

      /** The latest blocks, as `Block.watch` gives them: each one follows the one before it. */
      let chain: ReadonlyArray<Block.Head> = [];
      /** Whether what is known of the chain is not enough to go on: a head says more. */
      let stuck = true;

      // what is read here waits for nobody: the program may be saving a page meanwhile
      // no more of them wait than are remembered: before the first one left, the ends are asked for
      const heads = yield* Stream.toQueue(Block.watch, { capacity: recent, strategy: "sliding" });

      const latest = () => chain.at(-1)!.number;
      /**
       * The block the depth is counted from. The node of the tag may be ahead of the one of the
       * heads.
       */
      const top = () => smaller(latest(), tagged);
      /** How many blocks next to the head are read by their hash. */
      const byHash = () =>
        replacedAt !== undefined && latest() - replacedAt <= near ? BigInt(remembered) : near;
      const cursor = () => (ends.length === 0 ? start : ends.at(-1)!.number + 1n);
      /** The last block that is deep enough for a page. */
      const target = () => smaller(top() - depth, toBlock);

      /** A block at or below the head: one of `Block.watch`, or asked for by its number. */
      const headerOf = (number: bigint) => {
        const known = chain.find((head) => head.number === number);
        return known !== undefined
          ? Effect.succeed(known)
          : Effect.flatMap(arrived(number), (head) =>
              head === undefined ? Effect.fail(noBlock(number)) : Effect.succeed(head),
            );
      };

      /**
       * Where to start when no end is on the chain. From the first block of all when it is near:
       * everything is read again, and that is right whatever happened. Else as far back as a reorg
       * is followed. None when it went further back: what was read before the oldest end may be of
       * another chain too. It is at least as deep as the ends are apart, and the oldest was as
       * deep as the confirmations.
       */
      const startOver = (): bigint | undefined => {
        const [oldest, last] = [ends[0]!, ends.at(-1)!];
        const before = wellBefore(oldest);
        if (before <= first) return first;
        const isDeep =
          ends.length >= remembered ||
          tag !== undefined ||
          last.number - oldest.number + depth >= near;
        return isDeep ? undefined : before;
      };

      /**
       * The block at the height of the last end. A node that has none there is behind, or it is
       * on another chain, which is shorter. The oldest end says which, for all: what follows a
       * block that was replaced was replaced with it.
       *
       * None on another chain: at once when it is known where to start then, or that nobody can
       * say. Else after the time a node is given to get there.
       */
      const atLast = Effect.gen(function* () {
        const [oldest, last] = [ends[0]!, ends.at(-1)!];
        const now = yield* byNumber(last.number);
        if (now !== undefined) return now;
        const isNew = (head: Block.Head | undefined) =>
          head !== undefined && ends.every(({ hash }) => hash !== head.hash);
        const below = yield* arrived(oldest.number);
        const isOther = isNew(below);
        const from = startOver();
        if (isOther && (from === undefined || from === first)) return undefined;
        // two chains may have the first block of all in common: the end after it says so then
        const second = ends[1];
        if (from === first && second !== undefined && isNew(yield* byNumber(second.number))) {
          return undefined;
        }
        const came = below === undefined ? undefined : yield* arrived(last.number);
        if (came !== undefined || isOther) return came;
        return yield* isBehind(`${names.last} ${last.number}`);
      });

      /** Goes back to the last page that is still on the chain. */
      const goBack = Effect.gen(function* () {
        if (ends.length === 0) return;
        const top = yield* atLast;
        const hashAt = (number: bigint) =>
          Effect.flatMap(number === top?.number ? Effect.succeed(top) : arrived(number), (head) =>
            head === undefined ? isBehind(`${names.last} ${number}`) : Effect.succeed(head.hash),
          );
        const stand = top === undefined ? [] : yield* standing(ends, hashAt);
        const lost = ends[stand.length];
        if (lost === undefined) return;
        replacedAt = latest();
        const from = stand.length > 0 ? start : startOver();
        if (from === undefined || (floor !== undefined && lost.number < floor())) {
          return yield* Effect.fail(allReplaced());
        }
        start = from;
        ends = stand;
      });

      /**
       * Where the pages start. After those of an earlier run it is the block that follows them,
       * and `fromBlock` is only how far back a reorg takes them: a tag names a later block now
       * than it did then.
       */
      const begin = Effect.fnUntraced(function* (head: Block.Head) {
        if (hasBegun) return;
        const from = fromBlock === undefined ? undefined : yield* numberOf(fromBlock);
        hasBegun = true;
        const last = ends.at(-1);
        if (last === undefined) first = start = from ?? head.number + 1n;
        else if (from !== undefined && from <= last.number) first = from;
      });

      /** What a head says of the chain, and of the pages that were given. */
      const reach = Effect.fnUntraced(function* (head: Block.Head) {
        stuck = false;
        if (chain.length === 0) yield* begin(head);
        const tip = chain.at(-1);
        const index = chain.findLastIndex((block) => block.hash === head.parentHash);
        const parent = chain[index];
        // further ahead than that, the blocks in between were missed, and not replaced
        if (tip !== undefined && parent !== tip && head.number - tip.number <= recent) {
          replacedAt = tip.number > head.number ? tip.number : head.number;
        }
        const last = ends.at(-1);
        const isKnown = last === undefined || chain.some((block) => block.hash === last.hash);
        chain = [...chain.slice(0, index + 1), head].slice(-recent);
        // the blocks start here, or start over: the pages are asked about
        if (parent === undefined) return yield* goBack;
        // a reorg of blocks that a page covered: they are read again, from the first that changed
        if (parent !== tip && cursor() > head.number) {
          // the last page is of a chain that was left before: no page is of the blocks up to the
          // parent
          if (!isKnown) return yield* goBack;
          ends = ends.filter((end) => end.number < parent.number);
          if (parent.number >= first) ends = [...ends, parent];
          else start = first;
        }
      });

      /** What the heads that wait say, and which block has the tag by now. */
      const take = Effect.fnUntraced(function* (waiting: ReadonlyArray<Block.Head>) {
        for (const head of waiting) yield* reach(head);
        if (tag !== undefined && waiting.length > 0) tagged = yield* taggedBy(tag, tagged);
      });

      /** Whether a block follows the page before it. */
      const follows = (block: Block.Head) => {
        const last = ends.at(-1);
        return last === undefined || last.hash === block.parentHash;
      };

      /**
       * Some blocks, each by its hash. None unless they are one chain, which follows the page
       * before. An answer with the logs of another block is about that one: it is asked for again.
       */
      const each = Effect.fnUntraced(function* (from: bigint, to: bigint) {
        const numbers = Array.from({ length: Number(to - from) + 1 }, (_, i) => from + BigInt(i));
        const blocks = yield* Effect.forEach(numbers, headerOf, { concurrency: "unbounded" });
        const linked = blocks.every((block, index) =>
          index === 0 ? follows(block) : block.parentHash === blocks[index - 1]!.hash,
        );
        if (!linked) return undefined;
        const logs = yield* Effect.forEach(
          blocks,
          (block) => onChain(block, logsIn(criteria, { blockHash: block.hash })),
          { concurrency: "unbounded" },
        );
        const isOne = logs.every((of, index) =>
          of?.every(({ blockHash }) => (blockHash ?? blocks[index]!.hash) === blocks[index]!.hash),
        );
        const read: Read = {
          logs: logs.flatMap((of) => of ?? []),
          hash: blocks.at(-1)!.hash,
          first: blocks[0],
        };
        return isOne ? read : undefined;
      });

      /**
       * A range, by number. The hash of its last block is read before its logs: when the chain
       * changes in between, that hash is not on it any more, and the next page finds it. The
       * first block is read with the logs, where a reorg can reach it: it follows the page
       * before, or that page was replaced. So is the first block of all, which says later whether
       * this is still the same chain. Each log names its block: behind a gateway, a node that is
       * still on the chain of before gives the logs of blocks that were replaced.
       */
      const wide = Effect.fnUntraced(function* (from: bigint, to: bigint) {
        const { hash } = yield* headerOf(to);
        const isTied = ends.length > 0 && latest() - from <= recent;
        const asked = { fromBlock: from, toBlock: to };
        const none = Effect.succeed(undefined);
        // a node that does not give it reads the logs all the same
        const firstOfAll = Effect.orElseSucceed(byNumber(from), () => undefined);
        const {
          range: { logs },
          block,
        } = yield* Effect.all(
          {
            range: whole(
              Effect.map(Pace.logsOver(criteria, asked), (logs) => ({ ...asked, logs })),
            ),
            block: isTied ? headerOf(from) : ends.length === 0 ? firstOfAll : none,
          },
          { concurrency: "unbounded" },
        );
        const known = new Map(chain.map((head) => [head.number, head.hash])).set(to, hash);
        if (block !== undefined) known.set(from, block.hash);
        const isOne = logs.every(
          ({ blockNumber, blockHash }) => (known.get(blockNumber!) ?? blockHash) === blockHash,
        );
        const read: Read = { logs, hash, first: block };
        return isOne && (block === undefined || follows(block)) ? read : undefined;
      });

      /**
       * The blocks of the next page: as many up to the target as the node accepts, or the last
       * ones.
       */
      const next = Effect.suspend(() => {
        const from = cursor();
        const far = latest() - byHash();
        if (from > far) {
          const to = smaller(target(), from + smaller(near, most) - 1n);
          return Effect.map(each(from, to), (value) => ({ value, toBlock: to, pace }));
        }
        const read = (from: bigint, to: bigint) =>
          from === to
            ? each(from, to)
            : Effect.tapError(wide(from, to), (error) =>
                Effect.sync(() => paceIs(Pace.afterFailure(pace, to - from + 1n, error))),
              );
        return Pace.piece(read, from, smaller(target(), far), pace);
      });

      /** The next page, once there is a block for it. Ends after the last block asked for. */
      const pull = Effect.gen(function* () {
        for (;;) {
          // what came since the last page was asked for: the program, or the node, is late
          yield* take(yield* Queue.clear(heads));
          while (stuck || cursor() > target()) {
            if (!stuck && toBlock !== undefined && cursor() > toBlock) return yield* Cause.done();
            yield* take(yield* Queue.takeAll(heads));
          }
          const from = cursor();
          const { value, toBlock: to, pace: then } = yield* next;
          if (value === undefined) {
            // The page before, or a block of this one, was replaced. When that page stands, the
            // heads say what took the place of the block.
            yield* goBack;
            stuck = cursor() === from;
            continue;
          }
          paceIs(then);
          const { logs, hash, first: block } = value;
          // the first block of all is an end too: what comes after it is read again from there
          const start =
            ends.length === 0 && block !== undefined && from < to
              ? [{ number: from, hash: block.hash }]
              : ends;
          ends = kept([...start, { number: to, hash }]);
          const replaces = covered !== undefined && from <= covered;
          covered = to;
          const head = top();
          const range: Range = { fromBlock: from, toBlock: to, hash, replaces, head, logs, ends };
          return [range] as const;
        }
      });

      return Stream.fromPull(Effect.succeed(pull));
    });
    return again(Stream.unwrap(once));
  });
