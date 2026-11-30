/**
 * Functions as definitions: a name, the types of what it takes and returns,
 * and the errors it can revert with. A definition at an address builds calls.
 */
import type { Effect } from "effect";
import type * as Abi from "../abi/Abi.ts";
import type * as Call from "../call/Call.ts";
import type { AbiError } from "../errors/AbiError.ts";
import type { TypeOf, Values } from "../internal/abi.ts";
import type { Matching, Named, Unnamed } from "../internal/names.ts";
import { todo, todoSync } from "../internal/todo.ts";
import type * as Address from "../primitives/Address.ts";
import type * as Hex from "../primitives/Hex.ts";
import type * as Err from "./Err.ts";

export { parse } from "../abi/parse/fn.ts";

/** What a function does to the chain, as Solidity says it. */
export type Mutability = "pure" | "view" | "nonpayable" | "payable";

/** What a call of a payable function can carry. */
export interface Payment {
  readonly value?: bigint;
}

/** A function of a contract. */
export interface Fn<
  Name extends string,
  Args extends ReadonlyArray<unknown>,
  A,
  E,
  M extends Mutability,
> {
  readonly name: Name;
  /** `balanceOf(address)` */
  readonly signature: string;
  /** `0x70a08231` */
  readonly selector: Hex.Hex;
  readonly mutability: M;
  /** The function at a contract: call the result to build a call. */
  readonly at: (
    to: Address.Address,
  ) => (
    ...args: M extends "payable" ? [...Args, options?: Payment] : Args
  ) => M extends "pure" | "view" ? Call.View<A, E> : Call.Call<A, E>;
}

/** Any function, whatever it takes and returns. */
export type Any = Fn<string, any, any, any, any>;

/**
 * Defines a function of one mutability.
 *
 * The type argument names the inputs, in a tuple whose labels are the names
 * and whose types are not read: `Fn.view<[owner: _]>()(…)`. Without names, the
 * function takes the same arguments.
 */
type Definer<M extends Mutability> = <Names extends ReadonlyArray<unknown> = Unnamed>() => <
  const Name extends string,
  const Inputs extends ReadonlyArray<Abi.Type<any>>,
  A = void,
  const Outputs extends Abi.Fields | undefined = undefined,
  const Errors extends ReadonlyArray<Err.Any> = readonly [],
>(
  name: Name,
  definition: {
    readonly inputs: Inputs & Matching<Values<Inputs>, Names>;
    /** One returned value, a struct included. */
    readonly output?: Abi.Type<A>;
    /** Several returned values, by name. */
    readonly outputs?: Outputs;
    /** The custom errors the function can revert with. */
    readonly errors?: Errors;
  },
) => Fn<
  Name,
  Named<Values<Inputs>, Names>,
  Outputs extends Abi.Fields ? TypeOf<Outputs> : A,
  InstanceType<Errors[number]>,
  M
>;

export const pure: Definer<"pure"> = () => () => todoSync("Fn.pure");
export const view: Definer<"view"> = () => () => todoSync("Fn.view");
export const nonpayable: Definer<"nonpayable"> = () => () => todoSync("Fn.nonpayable");
export const payable: Definer<"payable"> = () => () => todoSync("Fn.payable");

/** The calldata of a call of the function: its selector, then its arguments. */
export const encodeInput: <Args extends ReadonlyArray<unknown>>(
  fn: Fn<string, Args, any, any, any>,
  ...args: Args
) => Effect.Effect<Hex.Hex, AbiError> = () => todo("Fn.encodeInput");

/** What the function returned, from the bytes a node answered. */
export const decodeOutput: <A>(
  fn: Fn<string, any, A, any, any>,
  data: Hex.Hex,
) => Effect.Effect<A, AbiError> = () => todo("Fn.decodeOutput");
