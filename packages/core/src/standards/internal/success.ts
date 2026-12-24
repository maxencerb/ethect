/**
 * A function of a token that says it worked with a `bool`, or with nothing, as USDT does: the
 * token reverts when it did not, so an answer of no bytes is `true`. OpenZeppelin's `SafeERC20`
 * reads it the same way.
 */
import type * as Fn from "../../contract/Fn.ts";
import { define } from "../../contract/internal/define.ts";
import { TypeId } from "../../contract/internal/function.ts";

/** The same function, an answer of no bytes read as `true`. */
export const orNothing = <F extends Fn.Any>(fn: F): F => {
  const definition = fn[TypeId];
  const outputs = { ...definition.outputs, empty: true };
  return define(fn.mutability, fn.name, { ...definition, outputs }) as F;
};
