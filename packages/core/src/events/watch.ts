import { Effect, Stream, type Types } from "effect";
import { asked } from "../chain/retry.ts";
import * as Ev from "../contract/Ev.ts";
import type { AbiError } from "../errors/AbiError.ts";
import type * as Transport from "../transport/service.ts";
import { heightOf, numberOf } from "./blocks.ts";
import { criteriaFor } from "./criteria.ts";
import { paced } from "./paced.ts";
import { pages } from "./pages.ts";
import * as Pace from "./range.ts";
import { Source } from "./Source.ts";

/**
 * Events as they happen. With `fromBlock`, the past ones first.
 *
 * A transport that can push has the node send each log. Otherwise a filter is installed on the node
 * and asked at each new block, and a node with no filters is asked for the logs of each block.
 * A node that takes the subscription is asked too, now and then, while it sends nothing: see `Ev.Source`.
 * `Ev.Source` forces one of them. A failure ends the stream, unless `retry` says to go on.
 */
export const watch: <
  const E extends Ev.Events,
  O extends Types.NoExcessProperties<Ev.WatchOptions<E>, O> = Ev.WatchOptions<E>,
>(
  events: E,
  options?: O,
) => Stream.Stream<
  Ev.Of<E>,
  Transport.Error | Ev.Replaced | AbiError | Ev.FilterError<E>,
  Transport.Transport
> = <const E extends Ev.Events>(events: E, options: Ev.WatchOptions<E> = {}) => {
  // Events that are deep enough are the pages, one event after the other.
  const { confirmations = 0 } = options;
  if (typeof confirmations === "string" || confirmations > 0) {
    return pages(events, options).pipe(
      Stream.map((page) => page.events),
      Stream.flattenIterable,
    );
  }
  const { fromBlock, maxRange } = options;
  const live = Stream.unwrap(
    Effect.gen(function* () {
      const criteria = yield* criteriaFor(events, options);
      // no log can match: none ever comes
      if (criteria === undefined) return Stream.never;
      const source = yield* Source;
      // without a block to start from: the block after the latest
      const from =
        fromBlock === undefined
          ? (yield* asked(numberOf("latest"))) + 1n
          : yield* asked(heightOf(fromBlock));
      return source.logs({ ...criteria, fromBlock: from }).pipe(
        Stream.chunks,
        Stream.map((logs) => Ev.decode(events, logs)),
        Stream.flattenIterable,
      );
    }),
  ).pipe(Stream.provideService(Pace.Most, Pace.mostOf(maxRange)));
  return paced(live, options);
};
