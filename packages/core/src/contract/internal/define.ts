/** A function from what it is made of: what every definer builds, by hand or from a signature. */
import type * as Address from "../../primitives/Address.ts";
import type * as Err from "../Err.ts";
import type * as Fn from "../Fn.ts";
import { type Definition, TypeId } from "./function.ts";
import { selectorOf, signatureOf } from "./signature.ts";
import { callOf } from "./view.ts";

/** The function `name`, of one mutability. */
export const define = <M extends Fn.Mutability>(
  mutability: M,
  name: string,
  definition: Definition,
): Fn.Fn<string, any, any, any, M> => {
  const signature = signatureOf(name, definition.inputs);
  const taken = definition.inputs.length;
  const fn: Fn.Fn<string, any, any, any, M> = {
    name,
    signature,
    selector: selectorOf(signature),
    mutability,
    [TypeId]: definition,
    at:
      (to: Address.Address) =>
      (...args: ReadonlyArray<unknown>) => {
        // Only a payable function takes a payment: it is there when there are more arguments than inputs.
        const paid = mutability === "payable" && args.length > taken;
        const payment = paid ? (args[taken] as Fn.Payment | undefined) : undefined;
        return callOf(fn, to, paid ? args.slice(0, taken) : args, payment?.value ?? 0n) as never;
      },
  };
  return fn;
};

/**
 * The same function, whose calls can also revert with `errors`: those of the
 * contract it is reached through. It no longer reverts with those of
 * `replaced`: the errors another of the same name took the place of.
 */
export const withErrors = <F extends Fn.Any>(
  fn: F,
  errors: ReadonlyArray<Err.Any>,
  replaced: ReadonlyArray<Err.Any> = [],
): F => {
  // what no definer built, such as several functions under one name, is left as it is
  if (!(TypeId in fn)) return fn;
  const definition = fn[TypeId];
  const kept = definition.errors.filter((error) => !replaced.includes(error));
  // a function that declares them all already is that function
  const same = kept.length === definition.errors.length;
  if (same && errors.every((error) => kept.includes(error))) return fn;
  const all = [...new Set([...kept, ...errors])];
  return define(fn.mutability, fn.name, { ...definition, errors: all }) as F;
};
