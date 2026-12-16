/**
 * Functions as definitions: a name, the types of what it takes and returns,
 * and the errors it can revert with. Called with its arguments, a function
 * gives its data: the function and the arguments, plain data. `at` puts it at
 * an address, `Erc20.balanceOf(owner).at(USDC)`, as `Erc20(USDC).balanceOf(owner)`
 * does: a call, which a read runs and a send sends.
 */
import { type Duration, type Effect, type Exit, Predicate } from "effect";
import type * as Abi from "../abi/Abi.ts";
import type * as Call from "../call/Call.ts";
import { effectOf } from "../abi/codec/parameters.ts";
import type { AbiError } from "../errors/AbiError.ts";
import type { ErrorOf, TypeOf, Values } from "../internal/abi.ts";
import type { Matching, Named, Unnamed } from "../internal/names.ts";
import type * as Address from "../primitives/Address.ts";
import type * as Hex from "../primitives/Hex.ts";
import type * as Err from "./Err.ts";
import { define, withRules } from "./internal/define.ts";
import type * as Revert from "./Revert.ts";
import * as Internal from "./internal/function.ts";

export { parse } from "../abi/parse/fn.ts";

/** What a function does to the chain, as Solidity says it. */
export type Mutability = "pure" | "view" | "nonpayable" | "payable";

/** The mutabilities of a function that reads, the ones a read rule (`cache`) goes on. */
export type Reading = "view" | "pure";

/**
 * A function of a contract. Call it with its arguments to get its data: nothing is encoded,
 * and nothing is sent. Its own `name` is the Solidity name, and its `length` the number of its
 * inputs.
 *
 * `F` is what encoding its arguments or decoding its result fails with beside an `AbiError`:
 * the errors of the types of your own it takes or returns (`Abi.mapOrFail`). `never` for any
 * other function.
 */
export interface Fn<
  Name extends string,
  Args extends ReadonlyArray<unknown>,
  A,
  E,
  M extends Mutability,
  F = never,
> {
  (...args: Args): Data<A, E, M, F>;
  readonly name: Name;
  /** `balanceOf(address)` */
  readonly signature: string;
  /** `0x70a08231` */
  readonly selector: Hex.Hex;
  readonly mutability: M;
  /** What it is made of: the types of its inputs and outputs, and its errors. Read by the library. */
  readonly [Internal.TypeId]: Internal.Definition<F>;
}

/**
 * A call of a function, as data: the function and its arguments. Nothing is encoded:
 * `Fn.encode` gives the bytes, and `at` puts it at an address, `balanceOf(owner).at(USDC)`.
 *
 * ```text
 * A   what the function returns: what a read gives
 * E   the errors it reverts with: its own, and those of the contract it is reached through
 * M   its mutability: a view or pure function is read, any is sent, a payable one takes `value`
 * F   what its types of your own fail with, encoded or decoded (`Abi.mapOrFail`): `never` for most
 * ```
 */
export interface Data<out A, out E = never, out M extends Mutability = Mutability, out F = never> {
  readonly fn: Fn<string, any, A, E, M, F>;
  readonly args: ReadonlyArray<unknown>;
  /**
   * The call of it at an address, `balanceOf(owner).at(USDC)`: an effect when the function only
   * reads, data to send otherwise.
   */
  at(to: Address.Address): M extends "view" | "pure" ? Call.Read<A, E, F> : Call.Write<A, E, M, F>;
}

/** Any function, whatever it takes and returns. */
export type Any = Fn<string, any, any, any, any, any>;

/**
 * What a read of a function can fail with, a failure of the node aside: the errors it reverts
 * with `E`, what its types of your own fail with `F`, a revert it does not declare, an
 * `AbiError`. What a rule of its cache is given, and may keep.
 */
export type Failure<E, F = never> = E | F | Revert.Revert | AbiError;

/**
 * How the answers of a function are kept, on each chain it is read on: the options of Effect's
 * `Cache.make` and `Cache.makeWith`, without the lookup, which is the read. `A` is what it
 * answers, `E` what a read of it can fail with (`Fn.Failure`).
 *
 * ```text
 * no rule                    the default: read past the cache, as if there were none; reads on
 *                            their way are not shared, except at a block hash
 * timeToLive: 0              not kept, and a read that starts while the same one is on its way
 *                            waits for its answer
 * timeToLive: "1 minute"     an answer the contract gave holds a minute, at any block
 * timeToLive: "Infinity"     it holds at every block: its key has no block
 * timeToLive: (exit) => …    decided by the answer, a revert included
 * ```
 *
 * At a block hash, an answer the contract gave is kept for good, in memory only, whatever the
 * function. A revert is kept as the node gave it, and each read decodes it with the errors of
 * its own contract; a rule `(exit) => …` is given it decoded with the errors of the function
 * the rule was written on, whichever read asked the node. A failure of the node is never kept,
 * whatever the rule. Nothing is kept under `Call.caching(false)`, `Call.rule(fn, false)` or a
 * capacity of 0, nor by a rule on a wallet given for no chain, `Eip1193.layer(provider)`: give
 * it its chain to keep (decision 43).
 */
export interface Cache<A, E> {
  /**
   * How many answers are kept, per chain. Past it, the answer read the longest ago leaves
   * first. Default 1,000. `0` keeps none in memory, and reads on their way are still shared.
   */
  readonly capacity?: number | undefined;
  /**
   * How long an answer holds after it is read, whatever the block it was read at. A duration
   * keeps an answer the contract gave, and no revert. A function is given every answer, a
   * revert included, as `Cache.makeWith` gives it. Without one, nothing is kept.
   */
  readonly timeToLive?: Duration.Input | ((exit: Exit.Exit<A, E>) => Duration.Input) | undefined;
}

/** What a definition says of its reads. */
export interface Rules<A, E> {
  /** How its answers are kept. */
  readonly cache?: Cache<A, E> | undefined;
}

/**
 * The rules a function takes: those of what it answers and fails with. `never` for a function
 * that writes: a read rule goes on a function that reads.
 */
export type RulesOf<F> =
  F extends Fn<string, any, infer A, infer E, Reading, infer T> ? Rules<A, Failure<E, T>> : never;

/**
 * Defines a function of one mutability.
 *
 * The type argument names the inputs, in a tuple whose labels are the names
 * and whose types are not read: `Fn.view<[owner: _]>()(…)`. Without names, the
 * function takes the same arguments.
 */
type Definer<M extends Mutability> = <Names extends ReadonlyArray<unknown> = Unnamed>() => <
  const Name extends string,
  const Inputs extends ReadonlyArray<Abi.Type<any, any>>,
  Output extends Abi.Type<any, any> | undefined = undefined,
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
    /**
     * How its answers are kept: `{ timeToLive: "Infinity" }` for an answer that never changes.
     * A function that writes takes none: it is not read.
     */
    readonly cache?: M extends Reading
      ? Cache<
          Returned<Output, Outputs>,
          Failure<
            InstanceType<Errors[number]>,
            ErrorOf<readonly [...Inputs, Output]> | ErrorOf<Outputs>
          >
        >
      : never;
  },
) => Fn<
  Name,
  Named<Values<Inputs>, Names>,
  Returned<Output, Outputs>,
  InstanceType<Errors[number]>,
  M,
  ErrorOf<readonly [...Inputs, Output]> | ErrorOf<Outputs>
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
  : Output extends Abi.Type<infer A, any>
    ? A
    : void;

/** What a definer is given, whatever the types. */
interface Written {
  readonly inputs: ReadonlyArray<Abi.Type<any, any>>;
  readonly output?: Abi.Type<any, any>;
  readonly outputs?: Abi.Fields | undefined;
  readonly errors?: ReadonlyArray<Err.Any>;
  readonly cache?: Cache<any, any> | undefined;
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
      rules:
        written.cache === undefined
          ? undefined
          : Object.freeze({ cache: written.cache, errors: written.errors ?? [] }),
    })) as Definer<M>;

/** Defines a function that reads nothing of the chain. Its data is read, as a `view`'s. */
export const pure: Definer<"pure"> = definer("pure");

/** Defines a function that reads the chain. Its data at an address is a read: `balanceOf(owner).at(USDC)`. */
export const view: Definer<"view"> = definer("view");

/** Defines a function that writes. Its data at an address is sent: `transfer(to, amount).at(USDC).pipe(Tx.send)`. */
export const nonpayable: Definer<"nonpayable"> = definer("nonpayable");

/** Defines a function that writes and takes ether: a call of it carries `value`. */
export const payable: Definer<"payable"> = definer("payable");

/**
 * Whether a definition is a function, and not a name that several functions share, an event or
 * an error: what tells them apart in a contract read from an ABI that is not `as const`.
 */
export const is = (definition: unknown): definition is Any =>
  Predicate.hasProperty(definition, Internal.TypeId);

/**
 * The calldata of a call of a function: its selector, then its arguments. No network, no reader.
 * An argument a type of your own refuses fails with its error, beside `AbiError`.
 */
export const encode = <F>(data: Data<any, any, any, F>): Effect.Effect<Hex.Hex, AbiError | F> =>
  effectOf(() => Internal.encodeInput(data.fn, data.args)) as Effect.Effect<Hex.Hex, AbiError | F>;

/** What the function returned, from the bytes a node answered. */
export const decode = <A, F>(
  fn: Fn<string, any, A, any, any, F>,
  data: Hex.Hex,
): Effect.Effect<A, AbiError | F> =>
  effectOf(() => Internal.decodeOutput(fn, data)) as Effect.Effect<A, AbiError | F>;

/**
 * The same function with other rules: the same selector, arguments and answer, and its answers
 * kept apart from those of `fn`, in a memory of its own. What `rules` says takes the place of
 * what the definition said, key by key, and inside `cache` field by field: a `capacity` alone
 * keeps the definition's `timeToLive`. To keep nothing, say `cache: { timeToLive: 0 }`. A new
 * memory at each call: call it once, where the function is defined. A function that writes
 * takes no read rule.
 *
 * ```ts
 * const allowance = Fn.rules(Erc20.allowance, { cache: { timeToLive: "1 minute" } })
 * ```
 */
export const rules = <
  Name extends string,
  Args extends ReadonlyArray<unknown>,
  A,
  E,
  M extends Reading,
  T,
>(
  fn: Fn<Name, Args, A, E, M, T>,
  rules: Rules<A, Failure<E, T>>,
): Fn<Name, Args, A, E, M, T> => withRules(fn, rules as Internal.Rules);
