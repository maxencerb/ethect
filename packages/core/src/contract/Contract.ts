/**
 * A contract: its functions, events and errors under one name, and its
 * functions bound to an address.
 */
import type * as Address from "../primitives/Address.ts";
import type * as Err from "./Err.ts";
import type * as Ev from "./Ev.ts";
import type * as Fn from "./Fn.ts";
import { withErrors } from "./internal/define.ts";
import { definitionOf as eventOf } from "./internal/event.ts";

// Each of the types below ends with `& {}`, so that it is shown, and written in the declarations
// a program emits, as the object it is: a contract reads as its functions, its events and its
// errors, and not as its whole record of definitions under three names.

/**
 * The functions at an address: each one builds calls.
 *
 * It reads what `at` returns, whatever holds it. So a name that several functions share, in a
 * contract parsed from signatures or from a JSON ABI, is bound as a function is: it is no
 * function, having no signature of its own, and it has an `at` all the same.
 */
export type Bound<Fns> = {
  readonly [K in keyof Fns]: Fns[K] extends { readonly at: (to: Address.Address) => infer Calls }
    ? Calls
    : never;
} & {};

/** The functions among definitions. */
export type Functions<D> = {
  readonly [K in keyof D as D[K] extends Fn.Any ? K : never]: D[K];
} & {};

/** The events among definitions. */
export type Events<D> = {
  readonly [K in keyof D as D[K] extends Ev.Any ? K : never]: D[K];
} & {};

/** The errors among definitions. */
export type Errors<D> = {
  readonly [K in keyof D as D[K] extends Fn.Any | Ev.Any ? never : K]: D[K];
} & {};

/** Functions whose calls can also fail with `E`: the errors of the contract they are reached through. */
type Failing<Fns, E> = {
  readonly [K in keyof Fns]: Fns[K] extends Fn.Fn<
    infer Name,
    infer Args,
    infer A,
    infer Own,
    infer M
  >
    ? Fn.Fn<Name, Args, A, Own | E, M>
    : Fns[K];
} & {};

/** A contract's definitions, sorted by what they are. */
export interface Contract<Fns, Evs = {}, Errs = {}> {
  /** The functions, unbound. An overloaded name takes each of its argument lists. */
  readonly fn: Fns;
  readonly ev: Evs;
  /** A contract's errors are typed failures of all its functions. */
  readonly err: Errs;
  /** The functions at an address. */
  readonly at: (to: Address.Address) => Bound<Fns>;
}

type Definitions = Readonly<Record<string, Fn.Any | Ev.Any | Err.Any>>;

/** The definitions of one kind, under their names. */
const only = <Kind extends Fn.Any | Ev.Any | Err.Any>(
  definitions: Definitions,
  is: (definition: Definitions[string]) => definition is Kind,
): Readonly<Record<string, Kind>> =>
  Object.fromEntries(Object.entries(definitions).filter((entry) => is(entry[1]))) as never;

// A function is an object. An event and an error are classes: an event is the one `Ev.make` built.
const isFunction = (definition: Definitions[string]): definition is Fn.Any =>
  typeof definition !== "function";
const isEvent = (definition: Definitions[string]): definition is Ev.Any =>
  eventOf(definition) !== undefined;
const isError = (definition: Definitions[string]): definition is Err.Any =>
  !isFunction(definition) && !isEvent(definition);

/**
 * Functions, events and errors, in one record. Each entry is sorted by what it
 * is, and the errors of the contract are failures of every function reached
 * through it.
 */
export const make = <const D extends Definitions>(
  definitions: D,
): Contract<
  Failing<Functions<D>, InstanceType<Extract<Errors<D>[keyof Errors<D>], Err.Any>>>,
  Events<D>,
  Errors<D>
> => {
  const err = only(definitions, isError);
  const errors = Object.values(err);
  const fn = Object.fromEntries(
    Object.entries(only(definitions, isFunction)).map(([name, one]) => [
      name,
      withErrors(one, errors),
    ]),
  );
  return {
    fn,
    ev: only(definitions, isEvent),
    err,
    at: (to: Address.Address) =>
      Object.fromEntries(Object.entries(fn).map(([name, one]) => [name, one.at(to)])),
  } as never;
};
