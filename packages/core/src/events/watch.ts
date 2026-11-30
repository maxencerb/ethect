import { type Duration, Effect, Stream } from "effect";
import * as Block from "../chain/Block.ts";
import * as Ev from "../contract/Ev.ts";
import type { AbiError } from "../errors/AbiError.ts";
import type * as Transport from "../transport/service.ts";
import { numberOf } from "./blocks.ts";
import { criteriaOf } from "./criteria.ts";
import type { Filter } from "./logs.ts";
import { pages } from "./pages.ts";
import { Source } from "./Source.ts";

/** Which events to watch, and how. */
export interface WatchOptions<E extends Ev.Events> extends Omit<Filter<E>, "toBlock"> {
  /** Only events this deep. Default `0`: at once, and a reorg may take one back (`log.removed`). */
  readonly confirmations?: number;
  /** How often to ask a transport that cannot push. Default: the block time. */
  readonly interval?: Duration.Input;
}

/** Events as they happen. With `fromBlock`, the past ones first. */
export const watch: <const E extends Ev.Events>(
  events: E,
  options?: WatchOptions<E>,
) => Stream.Stream<Ev.Of<E>, Transport.Error | AbiError, Transport.Transport> = (
  events,
  options = {},
) => {
  // Events that are deep enough are the pages, one event after the other.
  if ((options.confirmations ?? 0) > 0) {
    return pages(events, options).pipe(
      Stream.map((page) => page.events),
      Stream.flattenIterable,
    );
  }
  const { fromBlock, interval } = options;
  const live = Stream.unwrap(
    Effect.gen(function* () {
      const criteria = yield* Effect.fromResult(criteriaOf(events, options));
      // no log can match: none ever comes
      if (criteria === undefined) return Stream.never;
      const source = yield* Source;
      // without a block to start from: the block after the latest
      const from =
        fromBlock === undefined ? (yield* numberOf("latest")) + 1n : yield* numberOf(fromBlock);
      return source.logs({ ...criteria, fromBlock: from }).pipe(
        Stream.chunks,
        Stream.map((logs) => Ev.decode(events, logs)),
        Stream.flattenIterable,
      );
    }),
  );
  return interval === undefined ? live : Stream.provideService(live, Block.Interval, interval);
};
