/**
 * Functions as definitions: a name, the types of what it takes and returns,
 * and the errors it can revert with. A definition at an address builds calls.
 */
import { Effect } from "effect";
import type * as Abi from "../abi/Abi.ts";
import type * as Call from "../call/Call.ts";
import type { AbiError } from "../errors/AbiError.ts";
import type { TypeOf, Values } from "../internal/abi.ts";
import type { Matching, Named, Unnamed } from "../internal/names.ts";
import type * as Address from "../primitives/Address.ts";
import type * as Hex from "../primitives/Hex.ts";
import type * as Err from "./Err.ts";
import { define } from "./internal/define.ts";
import * as Internal from "./internal/function.ts";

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
  /** What it is made of: the types of its inputs and outputs, and its errors. Read by the library. */
  readonly [Internal.TypeId]: Internal.Definition;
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
  Output extends Abi.Type<any> | undefined = undefined,
  const Outputs extends Abi.Fields | undefined = undefined,
  const Errors extends ReadonlyArray<Err.Any> = readonly [],
>(
  name: Name,
  definition: {
    readonly inputs: Inputs & Matching<Values<Inputs>, Names>;
    /** One returned value, a struct included. */
    readonly output?: Output;
    /** Several returned values, by name. */
    readonly outputs?: Outputs;
    /** The custom errors the function can revert with. */
    readonly errors?: Errors;
  },
) => Fn<
  Name,
  Named<Values<Inputs>, Names>,
  Returned<Output, Outputs>,
  InstanceType<Errors[number]>,
  M
>;

/**
 * What a function returns: its `outputs` by name, the value of its `output`, or nothing.
 *
 * It is read from what the definition says and from nothing else. A function written where a
 * type is expected, as an entry of `Contract.make({ … })`, is not given that type for what it
 * returns: one that returns nothing returns `void` there too.
 */
type Returned<Output, Outputs> = Outputs extends Abi.Fields
  ? TypeOf<Outputs>
  : Output extends Abi.Type<infer A>
    ? A
    : void;

/** What a definer is given, whatever the types. */
interface Written {
  readonly inputs: ReadonlyArray<Abi.Type<any>>;
  readonly output?: Abi.Type<any>;
  readonly outputs?: Abi.Fields | undefined;
  readonly errors?: ReadonlyArray<Err.Any>;
}

/** What the function returns: several values by name, the one there is, or nothing. */
const outputsOf = ({ output, outputs }: Written): Internal.Outputs =>
  outputs !== undefined
    ? Internal.several(outputs)
    : output !== undefined
      ? Internal.one(output)
      : Internal.nothing;

const definer = <M extends Mutability>(mutability: M): Definer<M> =>
  (() => (name: string, written: Written) =>
    define(mutability, name, {
      inputs: written.inputs,
      outputs: outputsOf(written),
      errors: written.errors ?? [],
    })) as Definer<M>;

/** Defines a function that reads nothing of the chain. Its calls are effects, as those of a `view`. */
export const pure: Definer<"pure"> = definer("pure");

/** Defines a function that reads the chain. A call of it is also the effect of reading it. */
export const view: Definer<"view"> = definer("view");

/** Defines a function that writes. Its calls are sent as transactions. */
export const nonpayable: Definer<"nonpayable"> = definer("nonpayable");

/** Defines a function that writes and takes ether: its calls take `{ value }` as a last argument. */
export const payable: Definer<"payable"> = definer("payable");

/** The calldata of a call of the function: its selector, then its arguments. */
export const encodeInput = <Args extends ReadonlyArray<unknown>>(
  fn: Fn<string, Args, any, any, any>,
  ...args: Args
): Effect.Effect<Hex.Hex, AbiError> => Effect.fromResult(Internal.encodeInput(fn, args));

/** What the function returned, from the bytes a node answered. */
export const decodeOutput = <A>(
  fn: Fn<string, any, A, any, any>,
  data: Hex.Hex,
): Effect.Effect<A, AbiError> =>
  Effect.fromResult(Internal.decodeOutput(fn, data)) as Effect.Effect<A, AbiError>;
