/** A function from what it is made of: what every definer builds, by hand or from a signature. */
import type * as Err from "../Err.ts";
import type * as Fn from "../Fn.ts";
import { Data } from "./bound.ts";
import { type Definition, TypeId } from "./function.ts";
import { selectorOf, signatureOf } from "./signature.ts";

/**
 * The function `name`, of one mutability: called with arguments, it gives its data. Its own
 * `name` is the Solidity name, and its `length` the number of its inputs.
 */
export const define = <M extends Fn.Mutability>(
  mutability: M,
  name: string,
  definition: Definition,
): Fn.Fn<string, any, any, any, M, any> => {
  const signature = signatureOf(name, definition.inputs);
  const self = Object.assign(
    (...args: ReadonlyArray<unknown>): Fn.Data<unknown, unknown, M, unknown> =>
      new Data(self, args),
    { signature, selector: selectorOf(signature), mutability, [TypeId]: definition },
  ) as unknown as Fn.Fn<string, any, any, any, M, any>;
  // `name` and `length` are a function's own, and not writable: they are defined, not assigned
  Object.defineProperties(self, {
    name: { value: name },
    length: { value: definition.inputs.length },
  });
  return self;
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
