/**
 * Why a call reverted. Its revert data says it, read with the errors its calls declare. A contract
 * that hides the reason of another reverts with no data: an error that knows of one is asked
 * (`Why`), and may ask the node.
 */
import { Effect } from "effect";
import { type Explain, type Hidden, Why } from "../contract/internal/error.ts";
import type { Encoded } from "../call/Call.ts";
import type { Calls, Constructors } from "../internal/calls.ts";
import type * as Address from "../primitives/Address.ts";
import type * as StateOverride from "../rpc/shapes/execution/StateOverride.ts";
import type { Transport } from "../transport/service.ts";
import * as Declared from "./declared.ts";
import type { TxReverted } from "./errors.ts";

/** Why a call reverted, by what is known of it. It never fails. */
export const why = (
  errors: Constructors,
  known: Pick<Declared.Known, "data" | "unsure" | "cause">,
  hidden: Hidden,
): Effect.Effect<Declared.Why, never, Transport> => {
  const { data = "0x" } = known;
  const error = data === "0x" ? errors.find((error) => Why in error) : undefined;
  if (error === undefined) return Effect.succeed(Declared.read(errors, known));
  const explain = (error as unknown as { readonly [Why]: Explain })[Why];
  return Effect.map(explain(hidden), ({ reason, ...found }) => {
    if (reason !== undefined) return { reason };
    // what is behind says it, and nothing it does not say hides what was known
    const said = found.data !== undefined || found.unsure !== undefined;
    return Declared.read(errors, said ? found : { ...known, ...found });
  });
};

/**
 * The failure of calls that were measured on the latest block, and not sent: one of them reverts.
 */
export const measured = (
  { call, data, cause }: Pick<Declared.Known, "call" | "data" | "cause">,
  calls: Calls,
  encoded: ReadonlyArray<Encoded>,
  from: Address.Address,
  stateOverride?: StateOverride.StateOverride,
): Effect.Effect<never, TxReverted<unknown>, Transport> => {
  const source = { calls };
  const found = { call, data, ...(cause && { cause }) };
  const at = Declared.placeOf(found, source);
  // which call it was is not known: nothing is asked of the node
  if (at === undefined) return Effect.fail(Declared.reverted(found, source, []));
  const hidden: Hidden = {
    from,
    call: encoded[at]!,
    before: encoded.slice(0, at),
    block: "latest",
    stateOverride,
    blockOverride: undefined,
  };
  return Effect.flatMap(why(Declared.errorsOf(found, source), found, hidden), (known) =>
    Effect.fail(Declared.reverted(found, source, [], known)),
  );
};
