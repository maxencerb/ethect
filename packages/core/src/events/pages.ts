import { Cause, Effect, Queue, Stream } from "effect";
import * as Block from "../chain/Block.ts";
import * as Ev from "../contract/Ev.ts";
import type { AbiError } from "../errors/AbiError.ts";
import { TransportError } from "../errors/TransportError.ts";
import { noBlock } from "../internal/noBlock.ts";
import type * as Hash from "../primitives/Hash.ts";
import type * as Transport from "../transport/service.ts";
import {
  arrived,
  type Blocks,
  isBehind,
  numberOf,
  onChain,
  remembered,
  standing,
  wellBefore,
} from "./blocks.ts";
import { criteriaFor, logsIn } from "./criteria.ts";
import * as Range from "./range.ts";

/**
 * How many blocks next to the head are read one by one, by their hash. A range is read by
 * number, and a node that is a little behind answers it with the logs it has, and no error.
 *
 * They are as many as a reorg is followed while the head is that near one. What was replaced is
 * read again then, and a node that is behind answers a range with the logs that were there.
 */
const near = 8n;

/** How many of the latest blocks are remembered, as `Block.watch` does: a reorg is that deep at most. */
const recent = 256;

/** How many blocks follow a block that is deep enough: a whole number, and none for what is no number of blocks. */
const depthOf = (confirmations = 0) =>
  BigInt(Number.isFinite(confirmations) ? Math.max(0, Math.floor(confirmations)) : 0);

/**
 * The end of each page of an earlier run, oldest first: as many as a reorg is followed. Where two
 * end at one height, the chain has one of them at most, and both are kept until it is asked.
 */
const saved = (after: ReadonlyArray<Ev.Cursor>): Blocks =>
  after
    .map(({ toBlock, hash }) => ({ number: toBlock, hash }))
    .sort((a, b) => (a.number < b.number ? -1 : a.number > b.number ? 1 : 0))
    .slice(-remembered);

/** None of as many pages as are remembered is on the chain: nothing says how far back it is another one. */
const allReplaced = () =>
  new TransportError({
    reason: { _tag: "MalformedResponse", body: null },
    message: `None of the last ${remembered} pages saved is on this chain any more: it is another chain, or a reorg deeper than the pages follow. What was saved before them may be wrong too`,
  });

/** What was read of some blocks: their logs, and the hash of the last one. */
interface Read {
  readonly logs: Effect.Success<ReturnType<typeof logsIn>>;
  readonly hash: Hash.Hash;
}

/**
 * Past then live, one range of blocks at a time. An empty range is still a page.
 *
 * - A page is tied to the one before it by a hash: its first block follows the last block of
 *   that one. Where it does not, the pages go back to the last one that is still on the chain.
 * - The past comes in pages as wide as the node accepts. The blocks next to the head are read
 *   by their hash: up to 8 are one page.
 * - The blocks that come while a page is read, or while the program saves it, are read with
 *   what is left: a program that is late is given wider pages, and not more.
 */
export const pages: <const E extends Ev.Events>(
  events: E,
  options?: Ev.PagesOptions<E>,
) => Stream.Stream<
  Ev.Page<E>,
  Transport.Error | AbiError | Ev.FilterError<E>,
  Transport.Transport
> = (events, options = {}) => {
  const { fromBlock, toBlock, interval, after = [], maxRange, confirmations } = options;
  const stream = Stream.unwrap(
    Effect.gen(function* () {
      const criteria = yield* criteriaFor(events, options);
      const depth = depthOf(confirmations);
      const most = Range.mostOf(maxRange);
      let pace = Range.starting(most);

      /** The latest blocks, as `Block.watch` gives them: each one follows the one before it. */
      let chain: ReadonlyArray<Block.Head> = [];
      /** Where the last pages end. The next one starts after the last of them. */
      let ends = saved(after);
      /** Where the next page starts when there is no end to follow, and the first block of all. */
      let start = 0n;
      let first = 0n;
      /** Whether what is known of the chain is not enough to go on: a head says more. */
      let stuck = true;
      /** The number of the head before the last reorg, or after it when that is higher. */
      let replacedAt: bigint | undefined;

      // what is read here waits for nobody: the program may be saving a page meanwhile
      const heads = yield* Stream.toQueue(Block.watch, { capacity: "unbounded" });

      const latest = () => chain.at(-1)!.number;
      /** How many blocks next to the head are read by their hash. */
      const byHash = () =>
        replacedAt !== undefined && latest() - replacedAt <= near ? BigInt(remembered) : near;
      const cursor = () => (ends.length === 0 ? start : ends.at(-1)!.number + 1n);
      /** The last block that is deep enough for a page. */
      const target = () => Range.least(latest() - depth, toBlock);

      /** A block at or below the head: one of `Block.watch`, or asked for by its number. */
      const headerOf = (number: bigint) => {
        const known = chain.find((head) => head.number === number);
        return known !== undefined
          ? Effect.succeed(known)
          : Effect.flatMap(arrived(number), (head) =>
              head === undefined ? Effect.fail(noBlock(number)) : Effect.succeed(head),
            );
      };

      /** The hash the node has at the end of a page. */
      const askedFor = (number: bigint) =>
        Effect.flatMap(arrived(number), (head) =>
          head === undefined
            ? isBehind(`the last page saved ends at block ${number}`)
            : Effect.succeed(head.hash),
        );

      /** Goes back to the last page that is still on the chain. */
      const goBack = Effect.gen(function* () {
        const [oldest] = ends;
        if (oldest === undefined) return;
        const { length } = ends;
        ends = yield* standing(ends, askedFor);
        if (ends.length < length) replacedAt = latest();
        if (ends.length > 0) return;
        if (length >= remembered) return yield* Effect.fail(allReplaced());
        const before = wellBefore(oldest);
        start = before < first ? first : before;
      });

      /**
       * Where the pages start. After those of an earlier run it is the block that follows them,
       * and `fromBlock` is only how far back a reorg takes them: a tag names a later block now
       * than it did then.
       */
      const begin = Effect.fnUntraced(function* (head: Block.Head) {
        const from = fromBlock === undefined ? undefined : yield* numberOf(fromBlock);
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
          // the last page is of a chain that was left before: no page is of the blocks up to the parent
          if (!isKnown) return yield* goBack;
          ends = ends.filter((end) => end.number < parent.number);
          if (parent.number >= first) ends = [...ends, parent];
          else start = first;
        }
      });

      /** Whether a block follows the page before it. */
      const follows = (block: Block.Head) => {
        const last = ends.at(-1);
        return last === undefined || last.hash === block.parentHash;
      };

      /** Some blocks, each by its hash. None unless they are one chain, which follows the page before. */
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
        const read: Read = {
          logs: logs.flatMap((of) => of ?? []),
          hash: blocks.at(-1)!.hash,
        };
        return logs.includes(undefined) ? undefined : read;
      });

      /**
       * A range, by number. The hash of its last block is read before its logs: when the chain
       * changes in between, that hash is not on it any more, and the next page finds it. The
       * first block is read with the logs, where a reorg can reach it: it follows the page
       * before, or that page was replaced. Each log names its block: behind a gateway, a node
       * that is still on the chain of before gives the logs of blocks that were replaced.
       */
      const wide = Effect.fnUntraced(function* (from: bigint, to: bigint) {
        const { hash } = yield* headerOf(to);
        const tied = ends.length > 0 && latest() - from <= recent;
        const { logs, block } = yield* Effect.all(
          {
            logs: Range.logsOver(criteria, { fromBlock: from, toBlock: to }),
            block: tied ? headerOf(from) : Effect.succeed(undefined),
          },
          { concurrency: "unbounded" },
        );
        const known = new Map(chain.map((head) => [head.number, head.hash])).set(to, hash);
        const isOne = logs.every(
          ({ blockNumber, blockHash }) => (known.get(blockNumber!) ?? blockHash) === blockHash,
        );
        const read: Read = { logs, hash };
        return isOne && (block === undefined || follows(block)) ? read : undefined;
      });

      /** The blocks of the next page: as many up to the target as the node accepts, or the last ones. */
      const next = Effect.suspend(() => {
        const from = cursor();
        const far = latest() - byHash();
        if (from > far) {
          const to = Range.least(target(), from + Range.least(near, most) - 1n);
          return Effect.map(each(from, to), (value) => ({ value, toBlock: to, pace }));
        }
        const read = (from: bigint, to: bigint) => (from === to ? each : wide)(from, to);
        return Range.piece(read, from, Range.least(target(), far), pace);
      });

      /** The next page, once there is a block for it. Ends after the last block asked for. */
      const pull = Effect.gen(function* () {
        for (;;) {
          // what came since the last page was asked for: the program, or the node, is late
          for (const head of yield* Queue.clear(heads)) yield* reach(head);
          while (stuck || cursor() > target()) {
            if (!stuck && toBlock !== undefined && cursor() > toBlock) return yield* Cause.done();
            for (const head of yield* Queue.takeAll(heads)) yield* reach(head);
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
          pace = then;
          ends = [...ends, { number: to, hash: value.hash }].slice(-remembered);
          const page: Ev.Page<typeof events> = {
            fromBlock: from,
            toBlock: to,
            hash: value.hash,
            head: latest(),
            events: Ev.decode(events, value.logs),
          };
          return [page] as const;
        }
      });

      return Stream.fromPull(Effect.succeed(pull));
    }),
  );
  return interval === undefined ? stream : Stream.provideService(stream, Block.Interval, interval);
};
