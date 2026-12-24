/**
 * Why a call reverted. Its revert data says it, read with the errors its calls declare. A contract
 * that hides the reason of another reverts with no data: an error that knows of one is asked
 * (`Why`), and may ask the node.
 */
import { Effect } from "effect";
import * as Err from "../contract/Err.ts";
import { type Explain, type Hidden, Why } from "../contract/internal/error.ts";
import type { Encoded } from "../call/Call.ts";
import type { Calls, Constructors } from "../internal/calls.ts";
import type * as Address from "../primitives/Address.ts";
import type * as Hex from "../primitives/Hex.ts";
import type * as StateOverride from "../rpc/shapes/execution/StateOverride.ts";
import type { Transport } from "../transport/service.ts";
import * as Declared from "./declared.ts";
import type { TxReverted } from "./errors.ts";

/** Why a call reverted with `data`. It never fails. */
export const why = (
  errors: Constructors,
  data: Hex.Hex,
  hidden: Hidden,
): Effect.Effect<Declared.Why, never, Transport> => {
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

/** The failure of calls that were measured on the latest block, and not sent: one of them reverts. */
export const measured = (
  found: Declared.Known,
  calls: Calls,
  encoded: ReadonlyArray<Encoded>,
  from: Address.Address,
  stateOverride?: StateOverride.StateOverride,
): Effect.Effect<never, TxReverted<unknown>, Transport> => {
  const source = { calls };
  const at = Declared.placeOf(found, source);
  // which call it was is not known: nothing is asked of the node
  if (at === undefined) return Effect.fail(Declared.reverted(found, source, []));
  const hidden: Hidden = {
    from,
    call: encoded[at]!,
    before: encoded.slice(0, at),
    block: "latest",
    stateOverride,
  };
  return Effect.flatMap(
    why(Declared.errorsOf(found, source), found.data ?? "0x", hidden),
    (known) => Effect.fail(Declared.reverted(found, source, [], known)),
  );
};
