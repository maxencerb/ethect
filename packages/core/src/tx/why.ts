/**
 * Why a call reverted. Its revert data says it, read with the errors its calls declare. A contract
 * that hides the reason of another reverts with no data: an error that knows of one is asked
 * (`Why`), and may ask the node.
 */
import { Effect } from "effect";
import * as Err from "../contract/Err.ts";
import { type Explain, type Hidden, Why } from "../contract/internal/error.ts";
import type { Constructors } from "../internal/calls.ts";
import type { RpcError } from "../errors/RpcError.ts";
import type * as Hex from "../primitives/Hex.ts";
import type { Transport } from "../transport/service.ts";

/** Why a call reverted, as `Tx.Reverted` says it. */
export interface Known {
  /** One of the errors declared, or a plain revert. */
  readonly reason: unknown;
  /** What the node said of a contract behind that failed and did not revert. */
  readonly cause?: RpcError;
}

/** Why a call reverted with `data`. It never fails. */
export const why = (
  errors: Constructors,
  data: Hex.Hex,
  hidden: Hidden,
): Effect.Effect<Known, never, Transport> => {
  const known = data === "0x" ? errors.find((error) => Why in error) : undefined;
  if (known === undefined) return Effect.succeed({ reason: Err.decode(errors, data) });
  const explain = (known as unknown as { readonly [Why]: Explain })[Why];
  return Effect.map(
    explain(hidden),
    ({ data = "0x", reason = Err.decode(errors, data), cause }) => ({
      reason,
      ...(cause && { cause }),
    }),
  );
};
