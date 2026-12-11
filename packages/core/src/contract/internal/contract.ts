/**
 * A contract from its definitions, already sorted by what they are: how its
 * functions are bound to an address, and how another contract is added to it.
 * `Contract.make`, `Abi.parse` and `Abi.fromJson` all end here.
 */
import { Predicate } from "effect";
import type * as Address from "../../primitives/Address.ts";
import type * as Contract from "../Contract.ts";
import type * as Err from "../Err.ts";
import type * as Ev from "../Ev.ts";
import type * as Fn from "../Fn.ts";
import { withErrors } from "./define.ts";
import { type Again, TypeId as Shared } from "./overload.ts";

/** What `fn` holds under a key: a function, or a name that several functions share. */
interface Bindable {
  readonly name: string;
  readonly at: (to: Address.Address) => unknown;
}

type Functions = Readonly<Record<string, Bindable>>;
type Events = Readonly<Record<string, Ev.Any>>;
type Errors = Readonly<Record<string, Err.Any>>;

/** The name a key is of: `transfer` for `transfer`, and for `transfer(address,uint256)`. */
const nameOf = (key: string): string => {
  const parenthesis = key.indexOf("(");
  return parenthesis === -1 ? key : key.slice(0, parenthesis);
};

/**
 * The definitions of a contract and of another, in one record. What the other
 * declares under a name takes the place of what the contract had under that
 * name, and under its signatures.
 */
const replaced = <D>(
  own: Readonly<Record<string, D>>,
  more: Readonly<Record<string, D>>,
): Readonly<Record<string, D>> => {
  const names = new Set(Object.keys(more).map(nameOf));
  const kept = Object.entries(own).filter(([key]) => !names.has(nameOf(key)));
  return { ...Object.fromEntries(kept), ...more };
};

/**
 * Gives each function that its calls can also revert with `errors`, and no
 * longer with those of `gone`. A function is made once: a name that several
 * share holds the same functions as their signatures do.
 */
const failingWith = (errors: ReadonlyArray<Err.Any>, gone: ReadonlyArray<Err.Any>) => {
  const made = new Map<Fn.Any, Fn.Any>();
  const failing = (fn: Fn.Any): Fn.Any => {
    const next = made.get(fn) ?? withErrors(fn, errors, gone);
    made.set(fn, next);
    return next;
  };
  // a name that several functions share is made again, of the same functions as their signatures hold
  return (one: Bindable): Bindable =>
    Predicate.hasProperty(one, Shared) ? (one[Shared] as Again)(failing) : failing(one as Fn.Any);
};

/**
 * The record a contract holds under `key`. What is no contract holds none:
 * the types refuse it, and nothing throws.
 */
const recordOf = <D>(contract: unknown, key: "fn" | "ev" | "err"): Readonly<Record<string, D>> =>
  Predicate.hasProperty(contract, key) && Predicate.isObject(contract[key])
    ? (contract[key] as Readonly<Record<string, D>>)
    : {};

/** The contract of these functions, events and errors. */
export const make = <Fns extends Functions, Evs extends Events, Errs extends Errors>(
  fn: Fns,
  ev: Evs,
  err: Errs,
): Contract.Contract<Fns, Evs, Errs> => ({
  fn,
  ev,
  err,
  at: (to: Address.Address) => {
    // a loop and no entries: `at(to).transfer(…)` is often written inline, once per call
    const bound: Record<string, unknown> = {};
    for (const name of Object.keys(fn)) {
      const one = fn[name]!.at(to);
      // a function named `__proto__` is a key of its own, as in `fn`, and not the prototype
      if (name === "__proto__") {
        Object.defineProperty(bound, name, {
          value: one,
          enumerable: true,
          writable: true,
          configurable: true,
        });
      } else bound[name] = one;
    }
    return bound as never;
  },
  extend: (more: unknown) => {
    const errors = replaced(err, recordOf<Err.Any>(more, "err"));
    const all = Object.values(errors);
    const gone = Object.values(err).filter((error) => !all.includes(error));
    const failing = failingWith(all, gone);
    const functions = Object.entries(replaced(fn, recordOf<Bindable>(more, "fn")));
    return make(
      Object.fromEntries(functions.map(([key, one]) => [key, failing(one)])),
      replaced(ev, recordOf<Ev.Any>(more, "ev")),
      errors,
    ) as never;
  },
});
