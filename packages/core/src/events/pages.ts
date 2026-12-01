import { Effect, Predicate, Stream } from "effect";
import * as Block from "../chain/Block.ts";
import * as Ev from "../contract/Ev.ts";
import type { AbiError } from "../errors/AbiError.ts";
import type * as Hash from "../primitives/Hash.ts";
import type * as Transport from "../transport/service.ts";
import { type Blocks, hashAt, numberOf, onChain, remember, remembered, settle } from "./blocks.ts";
import { criteriaOf, logsIn } from "./criteria.ts";
import * as Range from "./range.ts";
import type { WatchOptions } from "./watch.ts";

/** The events of a range of blocks, with where the range ends: a cursor to resume from. */
export interface Page<E extends Ev.Events> {
  readonly fromBlock: bigint;
  readonly toBlock: bigint;
  /** The hash of `toBlock`. A later page that does not follow it means a reorg. */
  readonly hash: Hash.Hash;
  readonly events: ReadonlyArray<Ev.Of<E>>;
}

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

/** Past then live, one range of blocks at a time. An empty range is still a page. */
export const pages: <const E extends Ev.Events>(
  events: E,
  options?: WatchOptions<E> & { readonly toBlock?: bigint },
) => Stream.Stream<Page<E>, Transport.Error | AbiError, Transport.Transport> = (
  events,
  options = {},
) =>
  Stream.unwrap(
    Effect.gen(function* () {
      const criteria = yield* Effect.fromResult(criteriaOf(events, options));
      const depth = depthOf(options.confirmations);
      const { fromBlock, toBlock, interval } = options;
      let known: Blocks = [];
      let pace = Range.unknown;
      // where the pages start, and the block the next one starts at: known from the first head
      let first: bigint | undefined;
      let cursor = 0n;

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
              { logs: logsIn(criteria, { fromBlock: from, toBlock: to }), hash: hashOf(to) },
              { concurrency: "unbounded" },
            );

      /**
       * What a head changes: the blocks remembered, and the cursor when the chain replaced a
       * block that a page covered. Gives the last block that is deep enough for a page.
       */
      const reach = Effect.fnUntraced(function* (head: Block.Head) {
        const { standing, replacedFrom } = yield* settle(known, head);
        if (first === undefined) {
          first = fromBlock === undefined ? head.number + 1n : yield* numberOf(fromBlock);
          cursor = first;
        }
        if (replacedFrom !== undefined && replacedFrom < cursor) {
          cursor = replacedFrom < first ? first : replacedFrom;
        }
        known = kept(remember(standing, head), cursor);
        const deep = head.number - depth;
        return toBlock === undefined || deep < toBlock ? deep : toBlock;
      });

      /**
       * The page that starts at the cursor: as many blocks up to `target` as the node accepts.
       * None when its one block left the chain before it was read: a next head brings the
       * block that replaced it.
       */
      const next = Effect.fnUntraced(function* (target: bigint) {
        const from = cursor;
        const { value, toBlock: to, pace: then } = yield* Range.piece(read, from, target, pace);
        if (value === undefined) return undefined;
        pace = then;
        cursor = to + 1n;
        known = kept(remember(known, { number: to, hash: value.hash }), cursor);
        const page: Page<typeof events> = {
          fromBlock: from,
          toBlock: to,
          hash: value.hash,
          events: Ev.decode(events, value.logs),
        };
        return page;
      });

      /** Every page up to a block, then the end of the stream when that was the last block asked for. */
      const upTo = (target: bigint) =>
        Stream.concat(
          Stream.unfold(target, (target) =>
            cursor > target
              ? Effect.succeed(undefined)
              : Effect.map(next(target), (page) => page && ([page, target] as const)),
          ),
          Stream.suspend(() =>
            toBlock !== undefined && cursor > toBlock ? Stream.make(undefined) : Stream.empty,
          ),
        );

      const stream = Block.watch.pipe(
        // one head at a time: what a head changes is known before the next one is looked at
        Stream.flatMap((head) => Stream.unwrap(Effect.map(reach(head), upTo))),
        Stream.takeWhile(Predicate.isNotUndefined),
      );
      return interval === undefined
        ? stream
        : Stream.provideService(stream, Block.Interval, interval);
    }),
  );
