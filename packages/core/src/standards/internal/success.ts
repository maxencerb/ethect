/**
 * A function of a token that says it worked with a `bool`, or with nothing, as USDT does: the
 * token reverts when it did not, so `Tx.simulate` gives `true` for an answer of no bytes from an
 * address with code. OpenZeppelin's `SafeERC20` reads it the same way.
 */
import type * as Fn from "../../contract/Fn.ts";
import { define } from "../../contract/internal/define.ts";
import { TypeId } from "../../contract/internal/function.ts";

/** The same function, whose simulation is `true` when it returned no bytes. */
export const orNothing = <F extends Fn.Any>(fn: F): F => {
  const definition = fn[TypeId];
  const outputs = { ...definition.outputs, empty: true };
  return define(fn.mutability, fn.name, { ...definition, outputs }) as F;
};
