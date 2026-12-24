import { Cause, Effect, Queue, Stream } from "effect";
import * as Block from "../chain/Block.ts";
import * as Ev from "../contract/Ev.ts";
import type { AbiError } from "../errors/AbiError.ts";
import type * as Transport from "../transport/service.ts";
import { type Blocks, hashAt, numberOf, onChain, remember, remembered, settle } from "./blocks.ts";
import { criteriaFor, logsIn } from "./criteria.ts";
import * as Range from "./range.ts";

/** How many of the blocks that no page covers yet are remembered: as many as `Block.watch` does. */
const ahead = 256;

/** The blocks to remember: the last ones a page covered, and the latest of those after the cursor. */
const kept = (known: Blocks, cursor: bigint): Blocks => {
  const first = known.findIndex((block) => block.number >= cursor);
  const covered = first === -1 ? known.length : first;
  return [...known.slice(0, covered).slice(-remembered), ...known.slice(covered).slice(-ahead)];
};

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

/**
 * Past then live, one range of blocks at a time. An empty range is still a page.
 *
 * - The past comes in pages as wide as the node accepts. At the head a page is one block.
 * - The blocks that come while a page is read, or while the program saves it, are one range
 *   with what is left to read: a program that is late is given wider pages, and not more.
 * - After a reorg the next page starts at the first block that changed.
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
      let known = saved(after);
      let pace = Range.starting(Range.mostOf(maxRange));
      // where the pages never go back before: known from the first head
      let first: bigint | undefined;
      /** The block the next page starts at. */
      let cursor = 0n;
      /** The last block that is deep enough for a page. */
      let target = -1n;
      /** The latest block. */
      let latest = 0n;

      // what is read here waits for nobody: the program may be saving a page meanwhile
      const heads = yield* Stream.toQueue(Block.watch, { capacity: "unbounded" });
      /** The heads that came together while nothing was left to read: a page for each. */
      let together: ReadonlyArray<Block.Head> = [];

      /** The hash of a block: remembered when `Block.watch` gave it, read by number otherwise. */
      const hashOf = (number: bigint) => {
        const block = known.find((block) => block.number === number);
        return block === undefined ? hashAt(number) : Effect.succeed(block.hash);
      };

      /** The logs of some blocks with the hash of the last. One block is read by its hash: it is one version of it. */
      const read = (from: bigint, to: bigint) =>
        from === to
          ? Effect.flatMap(hashOf(to), (hash) =>
              onChain(
                { number: to, hash },
                Effect.map(logsIn(criteria, { blockHash: hash }), (logs) => ({ logs, hash })),
              ),
            )
          : Effect.all(
              {
                logs: Range.logsOver(criteria, { fromBlock: from, toBlock: to }),
                hash: hashOf(to),
              },
              { concurrency: "unbounded" },
            );

      /**
       * Where the pages start. After those of an earlier run it is the block that follows them,
       * and `fromBlock` is only how far back a reorg takes them: a tag names a later block now
       * than it did then.
       */
      const start = Effect.fnUntraced(function* (head: Block.Head) {
        const last = known.at(-1)?.number;
        const from = fromBlock === undefined ? undefined : yield* numberOf(fromBlock);
        if (last === undefined) return (first = cursor = from ?? head.number + 1n);
        cursor = last + 1n;
        return (first = from !== undefined && from <= last ? from : 0n);
      });

      /**
       * What a head changes: the blocks remembered, and the cursor when the chain replaced a
       * block that a page covered.
       */
      const reach = Effect.fnUntraced(function* (head: Block.Head) {
        const floor = first ?? (yield* start(head));
        const { standing, replacedFrom } = yield* settle(known, head);
        if (replacedFrom !== undefined && replacedFrom < cursor) {
          cursor = replacedFrom < floor ? floor : replacedFrom;
        }
        known = kept(remember(standing, head), cursor);
        latest = head.number;
        const deep = head.number - depth;
        target = toBlock === undefined || deep < toBlock ? deep : toBlock;
      });

      /**
       * The page that starts at the cursor: as many blocks up to the target as the node accepts.
       * None when its one block left the chain before it was read: a next head brings the
       * block that replaced it.
       */
      const next = Effect.fnUntraced(function* () {
        const from = cursor;
        const { value, toBlock: to, pace: then } = yield* Range.piece(read, from, target, pace);
        if (value === undefined) return undefined;
        pace = then;
        cursor = to + 1n;
        known = kept(remember(known, { number: to, hash: value.hash }), cursor);
        const page: Ev.Page<typeof events> = {
          fromBlock: from,
          toBlock: to,
          hash: value.hash,
          head: together.at(-1)?.number ?? latest,
          events: Ev.decode(events, value.logs),
        };
        return page;
      });

      /** The next page, once there is a block for it. Ends after the last block asked for. */
      const pull = Effect.gen(function* () {
        for (;;) {
          // what came since the last page was asked for: the program, or the node, is late
          const late = yield* Queue.clear(heads);
          if (late.length > 0) {
            for (const head of [...together, ...late]) yield* reach(head);
            together = [];
          }
          while (cursor > target) {
            if (first !== undefined && toBlock !== undefined && cursor > toBlock) {
              return yield* Cause.done();
            }
            const [head, ...others] = together.length > 0 ? together : yield* Queue.takeAll(heads);
            together = others;
            if (head !== undefined) yield* reach(head);
          }
          const page = yield* next();
          if (page !== undefined) return [page] as const;
          // nothing to read until a head says what replaced it
          target = cursor - 1n;
        }
      });

      return Stream.fromPull(Effect.succeed(pull));
    }),
  );
  return interval === undefined ? stream : Stream.provideService(stream, Block.Interval, interval);
};
