import { Effect, type Types } from "effect";
import * as Ev from "../contract/Ev.ts";
import type { AbiError } from "../errors/AbiError.ts";
import type * as Transport from "../transport/service.ts";
import { bound } from "./blocks.ts";
import { criteriaFor } from "./criteria.ts";
import * as Range from "./range.ts";

/**
 * Past events, in one array. It is one `eth_getLogs` when the node reads the range. A range it
 * refuses is asked in pieces it accepts, one request each, or as wide as `maxRange` says.
 */
export const logs: <
  const E extends Ev.Events,
  O extends Types.NoExcessProperties<Ev.Filter<E>, O> = Ev.Filter<E>,
>(
  events: E,
  filter?: O,
) => Effect.Effect<
  ReadonlyArray<Ev.Of<E>>,
  Transport.Error | AbiError | Ev.FilterError<E>,
  Transport.Transport
> = Effect.fnUntraced(function* <const E extends Ev.Events>(events: E, filter: Ev.Filter<E> = {}) {
  const criteria = yield* criteriaFor(events, filter);
  if (criteria === undefined) return [];
  const [fromBlock, toBlock] = yield* Effect.all([bound(filter.fromBlock), bound(filter.toBlock)]);
  const logs = yield* Range.between(criteria, fromBlock, toBlock).pipe(
    Effect.provideService(Range.Most, Range.mostOf(filter.maxRange)),
  );
  return Ev.decode(events, logs);
});
