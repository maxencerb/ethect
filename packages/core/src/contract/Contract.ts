/**
 * A contract: its functions, events and errors under one name, its functions
 * bound to an address, and the contract it makes with another.
 */
import type * as Call from "../call/Call.ts";
import type * as Address from "../primitives/Address.ts";
import type * as Err from "./Err.ts";
import type * as Ev from "./Ev.ts";
import type * as Fn from "./Fn.ts";
import * as Internal from "./internal/contract.ts";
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

/** The failures the errors of a contract are: an instance of one of them. */
type Thrown<Errs> = InstanceType<Extract<Errs[keyof Errs], Err.Any>>;

/** A call that can also fail with `E`. */
type FailingCall<C, E> =
  C extends Call.View<infer A, infer Own>
    ? Call.View<A, Own | E>
    : C extends Call.Call<infer A, infer Own>
      ? Call.Call<A, Own | E>
      : C;

/**
 * A function whose calls can also fail with `E`: the errors of the contract it is reached
 * through. A name that several functions share has no signature: its calls are those of the
 * functions it stands for, and they fail with `E` as theirs do.
 */
type Failing<F, E> =
  F extends Fn.Fn<infer Name, infer Args, infer A, infer Own, infer M>
    ? Fn.Fn<Name, Args, A, Own | E, M>
    : F extends {
          readonly name: infer Name;
          readonly signature?: undefined;
          readonly at: (to: Address.Address) => (...args: infer Args) => infer Calls;
        }
      ? {
          readonly name: Name;
          readonly signature?: undefined;
          readonly at: (to: Address.Address) => (...args: Args) => FailingCall<Calls, E>;
        }
      : F;

/** The name a key is of: `transfer` for `transfer`, and for `transfer(address,uint256)`. */
type NameOf<Key> = Key extends `${infer Name}(${string}` ? Name : Key;

/** The keys of a contract and of another: its own that are of no name the other declares, and the other's. */
type Keys<Own, More> =
  | Exclude<keyof Own, NameOf<keyof More> | `${NameOf<keyof More> & string}(${string}`>
  | keyof More;

/** What is under a key of both: what the other declares, or what the contract had. */
type At<Own, More, K> = K extends keyof More ? More[K] : K extends keyof Own ? Own[K] : never;

/**
 * The definitions of a contract and of another, in one record. What the other declares under a
 * name takes the place of what the contract had under that name, and under its signatures.
 */
type Replaced<Own, More> = { readonly [K in Keys<Own, More>]: At<Own, More, K> } & {};

/**
 * The contract that `base.extend(more)` gives: the definitions of both, and the errors of both
 * as failures of every function.
 *
 * It merges by name. What `more` declares under a name takes the place of what `base` had
 * under it: a function of the same name is the one of `more`, whatever each takes. Two
 * functions of one name are an overloaded name when one list declares both.
 *
 * It reads `fn`, `ev` and `err`, so a module that exports the three is a contract here:
 * `Contract.Extended<typeof Erc20, typeof Permit>`.
 */
export type Extended<Base, More> = More extends {
  readonly fn: infer MoreFns;
  readonly ev: infer MoreEvs;
  readonly err: infer MoreErrs;
}
  ? Base extends { readonly fn: infer Fns; readonly ev: infer Evs; readonly err: infer Errs }
    ? Contract<
        {
          readonly [K in Keys<Fns, MoreFns>]: Failing<
            At<Fns, MoreFns, K>,
            Thrown<Replaced<Errs, MoreErrs>>
          >;
        },
        Replaced<Evs, MoreEvs>,
        Replaced<Errs, MoreErrs>
      >
    : never
  : never;

/** A contract's definitions, sorted by what they are. */
export interface Contract<Fns, Evs = {}, Errs = {}> {
  /** The functions, unbound. An overloaded name takes each of its argument lists. */
  readonly fn: Fns;
  readonly ev: Evs;
  /** A contract's errors are typed failures of all its functions. */
  readonly err: Errs;
  /** The functions at an address. */
  readonly at: (to: Address.Address) => Bound<Fns>;
  /**
   * This contract and another, in one: the functions, events and errors of
   * both, and the errors of both as failures of every function. What the
   * other declares under a name takes the place of what this one had.
   */
  readonly extend: <More extends Contract<any, any, any>>(
    more: More,
  ) => Extended<Contract<Fns, Evs, Errs>, More>;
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
  {
    readonly [K in keyof D as D[K] extends Fn.Any ? K : never]: Failing<D[K], Thrown<Errors<D>>>;
  },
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
  return Internal.make(fn, only(definitions, isEvent), err) as never;
};
