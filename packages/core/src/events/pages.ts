import { Effect, Stream } from "effect";
import * as Ev from "../contract/Ev.ts";
import type { AbiError } from "../errors/AbiError.ts";
import type * as Transport from "../transport/service.ts";
import { criteriaFor } from "./criteria.ts";
import { paced } from "./paced.ts";
import * as Pace from "./range.ts";
import { reading } from "./reading.ts";

/** The words a failure of the pages has for where they end. */
const names = {
  last: "the last page saved ends at block",
  all: "None of the pages saved is on this chain any more: it is another chain, or a reorg deeper than the pages follow. What was saved before them may be wrong too: start again from an empty store",
};

/**
 * What the compiler says of a key that is no option: the type of such a key is a sentence. It is
 * `never` for a value of type `any`, which fits a sentence too.
 */
type Unknown<O, Known> = {
  readonly [K in Exclude<keyof O, Known>]: unknown extends O[K]
    ? never
    : K extends "pollingInterval"
      ? "`pollingInterval` is no option of Ev.pages: give `interval`"
      : `\`${K & string}\` is no option of Ev.pages`;
};

/**
 * The events of each range that is read, past then live. An empty range is still a page.
 *
 * The past is one `eth_getLogs` for each range the node accepts, then each new block is one more, when
 * `Block.watch` shows it. A failure ends the stream, unless `retry` says to go on.
 */
export const pages: <
  const E extends Ev.Events,
  O extends Ev.PagesOptions<E> & Unknown<O, keyof Ev.PagesOptions<E>> = Ev.PagesOptions<E>,
>(
  events: E,
  options?: O,
) => Stream.Stream<
  Ev.Page<E>,
  Transport.Error | Ev.Replaced | AbiError | Ev.FilterError<E>,
  Transport.Transport
> = <const E extends Ev.Events>(events: E, options: Ev.PagesOptions<E> = {}) => {
  const { maxRange, after = [] } = options;
  const stream = Stream.unwrap(
    Effect.map(criteriaFor(events, options), (criteria) =>
      reading(criteria, {
        ...options,
        after: after.map(({ toBlock, hash }) => ({ number: toBlock, hash })),
        most: Pace.mostOf(maxRange),
        names,
      }),
    ),
  ).pipe(
    Stream.map(({ fromBlock, toBlock, hash, replaces, head, ends, logs }) => ({
      fromBlock,
      toBlock,
      hash,
      replaces,
      head,
      ends: ends.map((end) => ({ toBlock: end.number, hash: end.hash })),
      events: Ev.decode(events, logs),
    })),
  );
  return paced(stream, options);
};
