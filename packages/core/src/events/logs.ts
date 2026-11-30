import type { Effect } from "effect";
import type * as Ev from "../contract/Ev.ts";
import { todo } from "../internal/todo.ts";
import type * as Address from "../primitives/Address.ts";
import type * as BlockId from "../rpc/shapes/BlockId.ts";
import type * as Transport from "../transport/service.ts";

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
) => Effect.Effect<ReadonlyArray<Ev.Of<E>>, Transport.Error, Transport.Transport> = () =>
  todo("Ev.logs");
