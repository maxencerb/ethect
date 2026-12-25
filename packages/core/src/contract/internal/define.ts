/** A function from what it is made of: what every definer builds, by hand or from a signature. */
import type * as Err from "../Err.ts";
import type * as Fn from "../Fn.ts";
import { Data } from "./bound.ts";
import { type Definition, type Rules, TypeId } from "./function.ts";
import { merge } from "../../internal/merge.ts";
import { Signature } from "./signature.ts";

/** What a function is made of, as it is written: the rest is worked out. */
interface Written extends Omit<Definition, "rules" | "known"> {
  readonly rules?: Rules | undefined;
  /** What a node knows it by, for a copy of a function. Without it, its name and its inputs. */
  readonly known?: Definition["known"];
}

/**
 * The function `name`, of one mutability: called with arguments, it gives its data. Its own
 * `name` is the Solidity name, and its `length` the number of its inputs. Without `rules`, it
 * says nothing of its reads, in an object of its own: the identity of its memory.
 */
export const define = <M extends Fn.Mutability>(
  mutability: M,
  name: string,
  definition: Written,
): Fn.Fn<string, any, any, any, M, any> => {
  const known = definition.known ?? new Signature(name, definition.inputs);
  const held: Definition = { ...definition, known, rules: definition.rules ?? Object.freeze({}) };
  const self = Object.assign(
    (...args: ReadonlyArray<unknown>): Fn.Data<unknown, unknown, M, unknown> =>
      new Data(self, args),
    { signature: known.text, mutability, [TypeId]: held },
  ) as unknown as Fn.Fn<string, any, any, any, M, any>;
  // `name` and `length` are a function's own, and not writable: they are defined, not assigned
  Object.defineProperties(self, {
    selector: { get: () => known.selector, enumerable: true },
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
  // the same rules object: the copy shares the memory of `fn`
  return define(fn.mutability, fn.name, { ...definition, errors: all }) as F;
};

/**
 * The same function with other rules: a new rules object, so answers kept apart from those of
 * `fn`. What `rules` says takes the place of what `fn` said, key by key, and `cache` field by
 * field.
 */
export const withRules = <F extends Fn.Any>(fn: F, rules: Rules): F => {
  const before = fn[TypeId].rules;
  // a key given as `undefined` is not set: what `fn` said holds
  const merged: Rules = merge(before, rules);
  const cache = before.cache === undefined ? rules.cache : merge(before.cache, rules.cache);
  // a nonpayable function said to leave nothing behind is read: a view for whoever calls it.
  // That the ABI says nonpayable stays in its rules, `sideEffects: false`
  const mutability =
    fn.mutability === "nonpayable" && merged.sideEffects === false ? "view" : fn.mutability;
  return define(mutability, fn.name, {
    ...fn[TypeId],
    rules: Object.freeze({
      ...merged,
      ...(cache !== undefined && { cache }),
      // the errors of the function the rule is written on
      errors: fn[TypeId].errors,
    }),
  }) as F;
};
