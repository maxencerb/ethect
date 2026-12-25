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
import { isType } from "../abi/Type.ts";
import type { AbiError } from "../errors/AbiError.ts";
import type { ErrorOf, TypeOf, Values } from "../internal/abi.ts";
import type { Defined, Matching, Named, Unnamed } from "../internal/names.ts";
import type * as Address from "../primitives/Address.ts";
import type * as Hex from "../primitives/Hex.ts";
import type * as Err from "./Err.ts";
import { define, withRules } from "./internal/define.ts";
import { calledOf } from "./internal/called.ts";
import { firstOf as firstOfFunctions } from "./internal/firstOf.ts";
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
  /**
   * What it is made of: the types of its inputs and outputs, and its errors. Read by the library.
   */
  readonly [Internal.TypeId]: Internal.Definition<F>;
}

/**
 * A call of a function, as data: the function and its arguments. Nothing is encoded:
 * `Fn.encodeCall` gives the bytes, and `at` puts it at an address, `balanceOf(owner).at(USDC)`.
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
  /** Bytes after its calldata, which the function does not read (`Call.suffix`). */
  readonly suffix?: Hex.Hex | undefined;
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
 * it its chain to keep.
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

/** What a function that reads says of its reads, and one said to have no side effects. */
interface Reads<A, E> {
  /** How its answers are kept. */
  readonly cache?: Cache<A, E> | undefined;
  /**
   * The most gas one call takes. A weight on its request, which the batching reader counts
   * against its `maxGas`: a request holds no more calls than that. One that is no positive
   * number counts for nothing. Never the `gas` of the `eth_call`. Not a rule of the cache: a
   * function that says only this is read past it.
   */
  readonly gas?: bigint | undefined;
}

/** What a definition says of its reads. */
export interface Rules<A, E> extends Reads<A, E> {
  /** Nothing: a function that reads has no side effects to speak of. */
  readonly sideEffects?: never;
}

/**
 * What a nonpayable function that leaves nothing behind says, in `Fn.rules` and
 * `Contract.rules`: `sideEffects: false`, and then the rules of a function that reads.
 */
export interface NoSideEffects<A, E> extends Reads<A, E> {
  /**
   * `false`: a call of it changes nothing, even run through Multicall3 beside other calls, as
   * Uniswap's QuoterV2 runs a swap, undoes it with a revert it catches, and returns the amounts.
   * Its call is then a read: an effect, batched, merged and kept like a view's. Only a definition
   * says it, in `Fn.rules` or `Contract.rules`: `Call.rule` does not take it.
   */
  readonly sideEffects: false;
}

/**
 * The rules a function takes: those of what it answers and fails with. For a nonpayable
 * function, `sideEffects: false` first, which makes it read. `never` for a payable function,
 * and one whose mutability is not known: a read rule goes on a function that reads.
 */
export type RulesOf<F> =
  F extends Fn<string, any, infer A, infer E, infer M, infer T>
    ? [M] extends [Reading]
      ? Rules<A, Failure<E, T>>
      : [M] extends ["nonpayable"]
        ? NoSideEffects<A, Failure<E, T>>
        : never
    : never;

/**
 * A definition: the name, then what the function takes and returns. `Names` are those of its
 * inputs.
 */
type Define<M extends Mutability, Names extends ReadonlyArray<unknown>> =
  /**
   * Defines a function of a contract: its name, then what it takes and returns, as
   * `Fn.view("totalSupply", { outputs: Abi.uint256 })`. A call of a `view` or a `pure` function is
   * read, and one of a `nonpayable` or a `payable` function is sent.
   */
  <
    const Name extends string,
    const Inputs extends ReadonlyArray<Abi.Type<any, any>> = readonly [],
    const Outputs extends
      | Abi.Type<any, any>
      | ReadonlyArray<Abi.Type<any, any>>
      | Abi.Fields
      | undefined = readonly [],
    const Errors extends ReadonlyArray<Err.Any> = readonly [],
  >(
    name: Name,
    ...definition: Defined<
      Names,
      Inputs,
      {
        /** The types of what it takes, in order. Left out, it takes nothing. */
        readonly inputs?: Inputs & Matching<Values<Inputs>, Names>;
        /**
         * What it returns: a type for one value, a struct included. Several values are a record of
         * types, or a list of them. Left out, it returns nothing.
         */
        readonly outputs?: Outputs;
        /** @deprecated It is `outputs`, for one value too. */
        readonly output?: "It is `outputs`, for one value too";
        /** The custom errors the function can revert with. */
        readonly errors?: Errors;
        /**
         * How its answers are kept: `{ timeToLive: "Infinity" }` for an answer that never changes.
         * A function that writes takes none: it is not read.
         */
        readonly cache?: M extends Reading
          ? Cache<
              Returned<Outputs>,
              Failure<InstanceType<Errors[number]>, ErrorOf<Inputs> | Refusals<Outputs>>
            >
          : never;
        /**
         * The most gas one call takes: the batching reader puts no more calls in one request than
         * its `maxGas` holds. A function that writes takes none: it is not read.
         */
        readonly gas?: M extends Reading ? bigint : never;
      }
    >
  ) => Fn<
    Name,
    Taken<Inputs, Names>,
    Returned<Outputs>,
    InstanceType<Errors[number]>,
    M,
    ErrorOf<Inputs> | Refusals<Outputs>
  >;

/**
 * Defines a function of one mutability: `Fn.view("totalSupply", { outputs: Abi.uint256 })`.
 *
 * A call of its own first names the inputs, for whoever calls the function: a tuple whose labels
 * are the names and whose types are not read, `Fn.view<[owner: _]>()("balanceOf", { … })`. The
 * function takes the same arguments either way.
 */
interface Definer<M extends Mutability> extends Define<M, Unnamed> {
  /** Names the inputs first, for whoever calls: `Fn.view<[owner: _]>()("balanceOf", { … })`. */
  <Names extends ReadonlyArray<unknown> = Unnamed>(): Define<M, Names>;
}

/**
 * What a function returns: the value of the one type its `outputs` are, else a value for each of a
 * list or of a record. Nothing when there is none.
 *
 * A type is told first: a struct is one value, and a plain object of types is several, which
 * Solidity encodes otherwise.
 *
 * It is read from what the definition says and from nothing else. A function written where a
 * type is expected, as an entry of `Contract.make({ … })`, is not given that type for what it
 * returns: one that returns nothing returns `void` there too.
 */
type Returned<Outputs> =
  Outputs extends Abi.Type<infer A, any>
    ? A
    : [keyof Outputs] extends [never]
      ? void
      : Outputs extends readonly []
        ? void
        : Outputs extends ReadonlyArray<unknown>
          ? Values<Outputs>
          : TypeOf<Outputs>;

/** What the types of your own among its `outputs` fail with. */
type Refusals<Outputs> = Outputs extends Abi.Type<any, infer E> ? E : ErrorOf<Outputs>;

/**
 * What a function takes, under the names given. Read from what the definition says and from nothing
 * else, as {@link Returned}: with no `inputs`, an entry of `Contract.make({ … })` takes nothing,
 * and not whatever any function takes.
 */
type Taken<Inputs, Names extends ReadonlyArray<unknown>> = Inputs extends infer Types extends
  ReadonlyArray<unknown>
  ? Named<Values<Types>, Names>
  : never;

/** What a definer is given, whatever the types. */
interface Written {
  readonly inputs?: ReadonlyArray<Abi.Type<any, any>>;
  readonly outputs?:
    | Abi.Type<any, any>
    | ReadonlyArray<Abi.Type<any, any>>
    | Abi.Fields
    | undefined;
  readonly errors?: ReadonlyArray<Err.Any>;
  readonly cache?: Cache<any, any> | undefined;
  readonly gas?: bigint | undefined;
}

const isList = (outputs: object): outputs is ReadonlyArray<Abi.Type<any, any>> =>
  Array.isArray(outputs);

/** What the function returns: nothing, the one value there is, several by place or by name. */
const outputsOf = ({ outputs = [] }: Written): Internal.Outputs =>
  isType(outputs)
    ? Internal.one(outputs)
    : isList(outputs)
      ? Internal.listed(outputs)
      : Internal.several(outputs);

const definer = <M extends Mutability>(mutability: M): Definer<M> => {
  const make = (name: string, written: Written = {}) =>
    define(mutability, name, {
      inputs: written.inputs ?? [],
      outputs: outputsOf(written),
      errors: written.errors ?? [],
      // a gas of 0 weighs nothing: as none
      rules:
        written.cache || written.gas
          ? Object.freeze({ cache: written.cache, gas: written.gas, errors: written.errors ?? [] })
          : undefined,
    });
  // with no name, it is the names of the inputs that were given, and they are types
  return ((name?: string, written?: Written) =>
    name === undefined ? make : make(name, written)) as Definer<M>;
};

/** Defines a function that reads nothing of the chain. Its data is read, as a `view`'s. */
export const pure: Definer<"pure"> = definer("pure");

/**
 * Defines a function that reads the chain. Its data at an address is a read:
 * `balanceOf(owner).at(USDC)`.
 */
export const view: Definer<"view"> = definer("view");

/**
 * Defines a function that writes. Its data at an address is sent:
 * `transfer(to, amount).at(USDC).pipe(Tx.send)`.
 */
export const nonpayable: Definer<"nonpayable"> = definer("nonpayable");

/** Defines a function that writes and takes ether: a call of it carries `value`. */
export const payable: Definer<"payable"> = definer("payable");

/**
 * Whether a definition is a function, and not a name that several functions share, an event or
 * an error: what tells them apart in a contract read from an ABI that is not `as const`.
 */
export const isFn = (definition: unknown): definition is Any =>
  Predicate.hasProperty(definition, Internal.TypeId);

/**
 * The calldata of a call of a function: its selector, then its arguments. No network, no reader.
 * An argument a type of your own refuses fails with its error, beside `AbiError`.
 */
export const encodeCall = <F>(data: Data<any, any, any, F>): Effect.Effect<Hex.Hex, AbiError | F> =>
  effectOf(() => Internal.encodeData(data)) as Effect.Effect<Hex.Hex, AbiError | F>;

/** What the function returned, from the bytes a node answered. */
export const decodeOutput = <A, F>(
  fn: Fn<string, any, A, any, any, F>,
  data: Hex.Hex,
): Effect.Effect<A, AbiError | F> =>
  effectOf(() => Internal.decodeOutput(fn, data)) as Effect.Effect<A, AbiError | F>;

/**
 * The bytes a node answers when a call of a function returned `output`: `Fn.decodeOutput` the other
 * way. For what answers in place of a contract: a mock of a node, a gateway of offchain lookups.
 * The calldata of a call is `Fn.encodeCall`.
 *
 * ```ts
 * const answer = yield* Fn.encodeOutput(Erc20.balanceOf, 7n); // "0x0000…0007"
 * ```
 *
 * A function that returns nothing answers `0x`. One of `Fn.optional` answers `0x` for `None`, and
 * one of `Fn.firstOf` the bytes of the first of its functions that can return the value.
 *
 * ```text
 * service   none
 * RPC       none
 * ```
 */
export const encodeOutput = <A, F>(
  fn: Fn<string, any, A, any, any, F>,
  output: NoInfer<A>,
): Effect.Effect<Hex.Hex, AbiError | F> =>
  effectOf(() => Internal.encodeOutput(fn, output)) as Effect.Effect<Hex.Hex, AbiError | F>;

/** A call read back from its calldata: the function called, its name, and its arguments. */
export type Called<F extends Any> =
  F extends Fn<infer Name, infer Args, any, any, any, any>
    ? { readonly name: Name; readonly fn: F; readonly args: Args }
    : never;

/**
 * The call that calldata makes, when it is a call of one of these functions: found by its
 * selector, with its arguments decoded. What a wallet shows before it signs, and what an
 * explorer shows after. `name` tells the functions apart, with the arguments of each:
 *
 * ```ts
 * const call = yield* Fn.decodeCall([Erc20.transfer, Erc20.approve], calldata);
 * if (call.name === "transfer") call.args; // [to: Address, value: bigint]
 * ```
 *
 * Calldata of any other function fails with an `AbiError`.
 *
 * ```text
 * service   none
 * RPC       none
 * ```
 */
export const decodeCall = <const Functions extends ReadonlyArray<Any>>(
  functions: Functions,
  data: Hex.Hex,
): Effect.Effect<
  Called<Functions[number]>,
  | AbiError
  | (Functions[number] extends infer Each
      ? Each extends Fn<string, any, any, any, any, infer F>
        ? // `any` is that of `Fn.Any`, for a list built at run time: it would hide `AbiError`
          0 extends 1 & F
          ? never
          : F
        : never
      : never)
> => effectOf(() => calledOf(functions, data)) as never;

/** The rules a function takes, by its mutability. */
export interface RulesBy<A, E> {
  readonly view: Rules<A, E>;
  readonly pure: Rules<A, E>;
  readonly nonpayable: NoSideEffects<A, E>;
}

/**
 * The mutability of a function with rules: a nonpayable one said to have no side effects is a view.
 */
export interface ReadAs<M> {
  readonly view: M;
  readonly pure: M;
  readonly nonpayable: "view";
}

/**
 * The same function with other rules: the same selector, arguments and answer, and its answers
 * kept apart from those of `fn`, in a memory of its own. What `rules` says takes the place of
 * what the definition said, key by key, and inside `cache` field by field: a `capacity` alone
 * keeps the definition's `timeToLive`. To keep nothing, say `cache: { timeToLive: 0 }`. A new
 * memory at each call: call it once, where the function is defined.
 *
 * A function that writes takes no read rule, with one exception: a nonpayable function said to
 * have no side effects, `sideEffects: false`, is a view from then on. Its call is a read, and
 * it takes `cache` and `gas`. Its mutability is `"view"`; that its ABI says nonpayable stays
 * in what it says, `sideEffects: false`.
 *
 * One signature, its rules and mutability looked up by the function's (`RulesBy`, `ReadAs`):
 * passed bare to a function of one's own, it keeps its types.
 *
 * ```ts
 * const allowance = Fn.rules(Erc20.allowance, { cache: { timeToLive: "1 minute" } })
 * const quote = Fn.rules(Quoter.quoteExactInputSingle, { sideEffects: false, gas: 500_000n })
 * ```
 *
 * ```text
 * service   none
 * RPC       none
 * ```
 */
export const rules = <
  Name extends string,
  Args extends ReadonlyArray<unknown>,
  A,
  E,
  M extends Reading | "nonpayable",
  T,
>(
  fn: Fn<Name, Args, A, E, M, T>,
  rules: RulesBy<A, Failure<E, T>>[M],
): Fn<Name, Args, A, E, ReadAs<M>[M], T> => withRules(fn as Any, rules as Internal.Rules) as never;

export { optional } from "./internal/optional.ts";

/** How `Fn.firstOf` asks its functions, and keeps its answers. */
export interface FirstOfOptions<A, E> {
  /**
   * `"together"`: every function, in one request with the batching reader; the first in order
   * that answers wins. `"inTurn"`: the next only after the one before gave no answer. Default
   * `"together"`.
   */
  readonly ask?: "together" | "inTurn" | undefined;
  /** How its answers are kept, as for one function. Without it, none is kept. */
  readonly cache?: Cache<A, E> | undefined;
}

/**
 * The function `Fn.firstOf` makes of `F`: called with the arguments they all take, put at an
 * address like one function. Its name and selector are the first's; its answer is the union of
 * theirs, and so are its errors.
 */
export type FirstOf<F extends ReadonlyArray<Any>> = Fn<
  F[0]["name"],
  Parameters<F[0]>,
  F[number] extends Fn<string, any, infer A, any, any, any> ? A : never,
  F[number] extends Fn<string, any, any, infer E, any, any> ? E : never,
  "view",
  F[number] extends Fn<string, any, any, any, any, infer T> ? T : never
>;

/**
 * Functions that give the same information, read as one function: the answer of the first that
 * answers. Called with the arguments they all take, and put at an address like one function:
 * `underlyingOf().at(wrapper)`. Its name, selector and arguments are the first's; its answer is
 * the union of theirs, and so are its errors. Its functions take the same arguments, which the
 * types check both ways. Types of the same TypeScript type pass that check, a `uint256` beside
 * a `uint128`, both `bigint`: a value out of the narrower one's range fails the read at run time.
 *
 * - `ask: "together"`, the default: all of them at once, the first in order that answers
 *   winning. On the batching reader that is one request, and inside a `Call.all` they join its
 *   `callMany`; alone, on a reader of the program's own with `callMany`, each is asked through
 *   `call`. `"inTurn"`: the next only after one gave no answer.
 * - Each function is asked as itself, past its own cache: its own request, its own `gas`, its
 *   own way of asking. So a `Fn.firstOf` among them works, and a `Fn.optional` among them always
 *   answers, its `None` too. "The first that answers, else `None`" is
 *   `Fn.optional(Fn.firstOf([...]))`, which gives `None` at an address with no code. A `gas` given
 *   to the `Fn.firstOf` itself counts for nothing: each function says its own.
 * - A revert, or an answer that does not decode, moves on. A failure of the node on a function
 *   placed before the one that answers fails the read: it is no answer, and under `"together"` a
 *   later function's answer does not save it. A failure after the one that answered is not
 *   looked at. When none answers, the read fails with the failure of the last, as
 *   `Effect.firstSuccessOf` does: bytes the last answered that do not decode fail as they do,
 *   never read with another function's type, and nothing is kept.
 * - The one that answered at an address is remembered, per chain (or per transport, as its
 *   memory is): later reads there ask it alone, and all of them again when it gives no answer.
 *   It remembers at most as many addresses as the capacity its rule gives (1,000 by default),
 *   the one used the longest ago leaving first; none under a capacity of 0. On a wallet given
 *   for no chain it remembers nothing.
 * - It takes a cache rule like one function, and always has a memory of its own: without
 *   `cache` it keeps no answer, and a read that starts while the same one is on its way waits
 *   for its answer. Its answers stay out of the store, whatever `Call.caching` and `Call.rule`
 *   say: under the key of its first function, it keeps what another answered.
 * - Past the cache it has no memory: it remembers nothing and asks every function at each read.
 *   So under `Call.caching(false)`, `Call.rule(fn, false)` and `Call.uncached`, and for a read
 *   with `gas`, a `stateOverride` or a `blockOverride`.
 * - `Fn.decodeOutput` of it reads the bytes a node answered, with the first of its functions they
 *   fit.
 *
 * ```ts
 * const underlyingOf = Fn.firstOf([asset, underlying, UNDERLYING_ASSET_ADDRESS, token], {
 *   cache: { timeToLive: "Infinity" },
 * })
 * ```
 *
 * ```text
 * service   none: its call at an address reads as a view's does
 * RPC       none; a read of it: an eth_call of each function asked, which the batching reader
 *           sends in one eth_call to Multicall3 aggregate3
 * ```
 */
export const firstOf: <
  const F extends readonly [
    Fn<string, any, any, any, Reading, any>,
    ...Array<Fn<string, any, any, any, Reading, any>>,
  ],
>(
  functions: F & {
    // the same arguments both ways: each takes the first's, and takes no other
    readonly [I in keyof F]: [Parameters<F[I]>] extends [Parameters<F[0]>]
      ? Fn<string, Parameters<F[0]>, any, any, Reading, any>
      : never;
  },
  options?: FirstOfOptions<
    F[number] extends Fn<string, any, infer A, any, any, any> ? A : never,
    Failure<
      F[number] extends Fn<string, any, any, infer E, any, any> ? E : never,
      F[number] extends Fn<string, any, any, any, any, infer T> ? T : never
    >
  >,
) => FirstOf<F> = (functions: ReadonlyArray<Any>, options?: FirstOfOptions<any, any>) =>
  firstOfFunctions(functions, options ?? {}) as never;
