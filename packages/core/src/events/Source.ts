import { Context } from "effect";
import type * as Ev from "../contract/Ev.ts";
import type * as Address from "../primitives/Address.ts";
import type * as Hex from "../primitives/Hex.ts";
import { subscription } from "./sources/subscription.ts";

/** The logs a source is asked for: those of these contracts and topics, from a block on. */
export interface Asked {
  readonly address?: Address.Address | ReadonlyArray<Address.Address>;
  readonly topics: ReadonlyArray<Hex.Hex | ReadonlyArray<Hex.Hex> | null>;
  readonly fromBlock: bigint;
}

// Its type is declared in the file of its module, `Ev`, which gives the value under that name.
export type Source = Ev.Source;

export const Source: Context.Reference<Source> = Context.Reference<Source>(
  "@ethect/core/Ev/Source",
  { defaultValue: () => subscription },
);
