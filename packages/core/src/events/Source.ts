import { Context, type Stream } from "effect";
import type * as Address from "../primitives/Address.ts";
import type * as Hex from "../primitives/Hex.ts";
import type * as Log from "../rpc/shapes/chain/Log.ts";
import type * as Transport from "../transport/service.ts";
import { subscription } from "./sources/subscription.ts";

/** The logs a source is asked for: those of these contracts and topics, from a block on. */
export interface Asked {
  readonly address?: Address.Address | ReadonlyArray<Address.Address>;
  readonly topics: ReadonlyArray<Hex.Hex | ReadonlyArray<Hex.Hex> | null>;
  readonly fromBlock: bigint;
}

/** How logs arrive. The default picks from what the transport can do. */
export interface Source {
  readonly logs: (filter: Asked) => Stream.Stream<Log.Log, Transport.Error, Transport.Transport>;
}

/**
 * The source `Ev.watch` reads. Its default is `Ev.subscription`, which is
 * `Ev.filter` on a transport that cannot push, which is `Ev.polling` on a node
 * that has no filters.
 */
export const Source: Context.Reference<Source> = Context.Reference<Source>(
  "@ethect/core/Ev/Source",
  { defaultValue: () => subscription },
);
