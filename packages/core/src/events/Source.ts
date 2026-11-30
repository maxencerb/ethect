import { Context, type Stream } from "effect";
import { todoStream } from "../internal/todo.ts";
import type * as Address from "../primitives/Address.ts";
import type * as Hex from "../primitives/Hex.ts";
import type * as Log from "../rpc/shapes/chain/Log.ts";
import type * as Transport from "../transport/service.ts";

/** How logs arrive. The default picks from what the transport can do. */
export interface Source {
  readonly logs: (filter: {
    readonly address?: Address.Address | ReadonlyArray<Address.Address>;
    readonly topics: ReadonlyArray<Hex.Hex | ReadonlyArray<Hex.Hex> | null>;
    readonly fromBlock: bigint;
  }) => Stream.Stream<Log.Log, Transport.Error, Transport.Transport>;
}

export const Source: Context.Reference<Source> = Context.Reference<Source>(
  "@ethect/core/Ev/Source",
  { defaultValue: () => ({ logs: () => todoStream("Ev.Source") }) },
);
