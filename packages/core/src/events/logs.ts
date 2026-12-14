import { Effect } from "effect";
import * as Ev from "../contract/Ev.ts";
import type { AbiError } from "../errors/AbiError.ts";
import type * as Transport from "../transport/service.ts";
import { bound } from "./blocks.ts";
import { criteriaFor } from "./criteria.ts";
import { between } from "./range.ts";

/** Past events, in one array. A wide range is asked in pieces the node accepts. */
export const logs: <const E extends Ev.Events>(
  events: E,
  filter?: Ev.Filter<E>,
) => Effect.Effect<
  ReadonlyArray<Ev.Of<E>>,
  Transport.Error | AbiError | Ev.FilterError<E>,
  Transport.Transport
> = Effect.fnUntraced(function* <const E extends Ev.Events>(events: E, filter: Ev.Filter<E> = {}) {
  const criteria = yield* criteriaFor(events, filter);
  if (criteria === undefined) return [];
  const [fromBlock, toBlock] = yield* Effect.all([bound(filter.fromBlock), bound(filter.toBlock)]);
  return Ev.decode(events, yield* between(criteria, fromBlock, toBlock));
});
