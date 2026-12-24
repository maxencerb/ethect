import { Effect, Stream } from "effect";
import * as Block from "../chain/Block.ts";
import * as Ev from "../contract/Ev.ts";
import type { AbiError } from "../errors/AbiError.ts";
import type * as Transport from "../transport/service.ts";
import { criteriaFor } from "./criteria.ts";
import * as Pace from "./range.ts";
import { reading } from "./reading.ts";

/** The words a failure of the pages has for where they end. */
const names = {
  last: "the last page saved ends at block",
  all: "pages saved is on this chain any more: it is another chain, or a reorg deeper than the pages follow. What was saved before them may be wrong too",
};

/** The events of each range that is read, past then live. An empty range is still a page. */
export const pages: <const E extends Ev.Events>(
  events: E,
  options?: Ev.PagesOptions<E>,
) => Stream.Stream<
  Ev.Page<E>,
  Transport.Error | AbiError | Ev.FilterError<E>,
  Transport.Transport
> = (events, options = {}) => {
  const { interval, maxRange, after = [] } = options;
  const stream = Stream.unwrap(
    Effect.map(criteriaFor(events, options), (criteria) =>
      reading(criteria, {
        ...options,
        after: after.map(({ toBlock, hash }) => ({ number: toBlock, hash })),
        most: Pace.mostOf(maxRange),
        names,
      }),
    ),
  ).pipe(Stream.map(({ logs, ...range }) => ({ ...range, events: Ev.decode(events, logs) })));
  return interval === undefined ? stream : Stream.provideService(stream, Block.Interval, interval);
};
