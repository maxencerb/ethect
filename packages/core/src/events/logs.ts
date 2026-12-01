import { Effect } from "effect";
import * as Ev from "../contract/Ev.ts";
import type { AbiError } from "../errors/AbiError.ts";
import type * as Address from "../primitives/Address.ts";
import type * as BlockId from "../rpc/shapes/BlockId.ts";
import type * as Transport from "../transport/service.ts";
import { bound } from "./blocks.ts";
import { criteriaOf } from "./criteria.ts";
import { between } from "./range.ts";

/** Which logs to ask for. */
export interface Filter<E extends Ev.Events> {
  readonly address?: Address.Address | ReadonlyArray<Address.Address>;
  /** Indexed fields to match, each one value or several. For one event. */
  readonly args?: E extends Ev.Any
    ? { readonly [K in keyof E["indexed"]]?: E["indexed"][K] | ReadonlyArray<E["indexed"][K]> }
    : never;
  readonly fromBlock?: BlockId.BlockId;
  readonly toBlock?: BlockId.BlockId;
}

/** Past events, in one array. A wide range is asked in pieces the node accepts. */
export const logs: <const E extends Ev.Events>(
  events: E,
  filter?: Filter<E>,
) => Effect.Effect<ReadonlyArray<Ev.Of<E>>, Transport.Error | AbiError, Transport.Transport> = (
  events,
  filter = {},
) =>
  Effect.gen(function* () {
    const criteria = yield* Effect.fromResult(criteriaOf(events, filter));
    if (criteria === undefined) return [];
    const [fromBlock, toBlock] = yield* Effect.all([
      bound(filter.fromBlock),
      bound(filter.toBlock),
    ]);
    return Ev.decode(events, yield* between(criteria, fromBlock, toBlock));
  });
