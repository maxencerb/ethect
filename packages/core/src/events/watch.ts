import { Effect, Stream } from "effect";
import * as Block from "../chain/Block.ts";
import * as Ev from "../contract/Ev.ts";
import type { AbiError } from "../errors/AbiError.ts";
import type * as Transport from "../transport/service.ts";
import { numberOf } from "./blocks.ts";
import { criteriaFor } from "./criteria.ts";
import { pages } from "./pages.ts";
import * as Range from "./range.ts";
import { Source } from "./Source.ts";

/** Events as they happen. With `fromBlock`, the past ones first. */
export const watch: <const E extends Ev.Events>(
  events: E,
  options?: Ev.WatchOptions<E>,
) => Stream.Stream<
  Ev.Of<E>,
  Transport.Error | Ev.Replaced | AbiError | Ev.FilterError<E>,
  Transport.Transport
> = (events, options = {}) => {
  // Events that are deep enough are the pages, one event after the other.
  const { confirmations = 0 } = options;
  if (typeof confirmations === "string" || confirmations > 0) {
    return pages(events, options).pipe(
      Stream.map((page) => page.events),
      Stream.flattenIterable,
    );
  }
  const { fromBlock, interval, maxRange } = options;
  const live = Stream.unwrap(
    Effect.gen(function* () {
      const criteria = yield* criteriaFor(events, options);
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
  ).pipe(Stream.provideService(Range.Most, Range.mostOf(maxRange)));
  return interval === undefined ? live : Stream.provideService(live, Block.Interval, interval);
};
