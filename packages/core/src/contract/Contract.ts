/**
 * A contract: its functions, events and errors under one name, and its
 * functions bound to an address.
 */
import { todoSync } from "../internal/todo.ts";
import type * as Address from "../primitives/Address.ts";
import type * as Err from "./Err.ts";
import type * as Ev from "./Ev.ts";
import type * as Fn from "./Fn.ts";

/** The functions at an address: each one builds calls. */
export type Bound<Fns> = {
  readonly [K in keyof Fns]: Fns[K] extends Fn.Any ? ReturnType<Fns[K]["at"]> : never;
};

/** The functions among definitions. */
export type Functions<D> = { readonly [K in keyof D as D[K] extends Fn.Any ? K : never]: D[K] };

/** The events among definitions. */
export type Events<D> = { readonly [K in keyof D as D[K] extends Ev.Any ? K : never]: D[K] };

/** The errors among definitions. */
export type Errors<D> = {
  readonly [K in keyof D as D[K] extends Fn.Any | Ev.Any ? never : K]: D[K];
};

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

/** Functions, events and errors, in one record. */
export const make: <const D extends Readonly<Record<string, Fn.Any | Ev.Any | Err.Any>>>(
  definitions: D,
) => Contract<Functions<D>, Events<D>, Errors<D>> = () => todoSync("Contract.make");
