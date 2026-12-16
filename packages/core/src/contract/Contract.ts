/**
 * A contract: one record of its definitions, its functions, events and errors
 * side by side under their names. A standard, `Erc20`, is one. Its
 * errors are failures of every function reached through it. Called with an
 * address, it gives its functions bound there: `Vault(VAULT).deposit(…)` is a
 * call at `VAULT`, and `Vault.deposit(…)` the data of one, at no address.
 */
import type * as Call from "../call/Call.ts";
import type * as Address from "../primitives/Address.ts";
import type * as Err from "./Err.ts";
import type * as Ev from "./Ev.ts";
import type * as Fn from "./Fn.ts";
import * as Internal from "./internal/contract.ts";

// Most of the types below end with `& {}`, so that each is shown, and written in the declarations
// a program emits, as the object it is: a contract reads as its definitions. `Bound` does not: a
// function of one's own that returns a contract at an address, of any contract, is written with
// its name, `Contract.Bound<C>`. Expanded, its declaration would index a type it cannot.

/**
 * Several functions under the name they share: one function that takes each
 * of their argument lists. Each of them is also there under its signature.
 * Declared here, in a module of the package, so that a program can name it.
 */
export type Overloaded<Name extends string, Variants extends Fn.Any> = {
  /** The arguments say which of the functions is called. */
  (...args: Parameters<Variants>): ReturnType<Variants>;
  readonly name: Name;
  /** It has none of its own: that is what tells it from a function. */
  readonly signature?: undefined;
} & {};

/** What a contract holds under a name: a function, a name that several functions share, an event, an error. */
export type Definition = Fn.Any | Overloaded<string, Fn.Any> | Ev.Any | Err.Any;

/**
 * Any contract: definitions under their names, as they are written for `Contract.make`, or a
 * contract, which is also a function that an address is given to. A function that gives no
 * object is none.
 */
export type Any = { readonly [key: string]: Definition } | ((to: Address.Address) => object);

/** What is a function under a key of a contract: a function, or a name that several share. */
type FunctionIn<D> = Extract<D, Fn.Any | Overloaded<string, Fn.Any>>;

/**
 * A contract at an address, `Erc20(USDC)`: each of its functions, bound to that address.
 * Called, one gives its call there: an effect when it only reads, data to send otherwise. A
 * function takes the arguments its definition declares: handed over as it is, to
 * `Effect.forEach` or `map`, it drops the index and the list they give. A name that several
 * functions share takes all it is given and picks by it: hand it over with an arrow,
 * `(id) => c.get(id)`, or the index picks the function that takes two.
 *
 * Its functions are on its prototype, read at the address: take them off it,
 * `const { balanceOf } = Erc20(USDC)`, and do not copy it, `{ ...Erc20(USDC) }` has none of
 * them. As a string, it is `Contract(0x…)`, with the address it is at. A contract only known when the program runs, read
 * from a JSON ABI that is not `as const`, has a function under any name.
 */
export type Bound<C> = {
  readonly [K in keyof C as [FunctionIn<C[K]>] extends [never] ? never : K]: FunctionIn<
    C[K]
  > extends (...args: infer Args) => infer D
    ? (...args: Args) => Call.Of<D>
    : never;
};

/** Its definitions, and what puts them at an address: `Erc20.balanceOf`, and `Erc20(USDC)`. */
// the function first: a contract of any kind, `At<C>`, called with an address gives `Bound<C>`
export type At<C> = ((to: Address.Address) => Bound<C>) & C;

/** The functions of a contract, a name that several share included. */
export type Functions<C> = {
  readonly [K in keyof C as C[K] extends Fn.Any | Overloaded<string, Fn.Any> ? K : never]: C[K];
} & {};

/** The events of a contract. */
export type Events<C> = {
  readonly [K in keyof C as C[K] extends Ev.Any ? K : never]: C[K];
} & {};

/** The errors of a contract: what is neither a function nor an event. */
export type Errors<C> = {
  readonly [
    K in keyof C as C[K] extends Fn.Any | Overloaded<string, Fn.Any> | Ev.Any ? never : K
  ]: C[K];
} & {};

/** The failures the errors of a contract are: an instance of one of them. */
type Thrown<C> = InstanceType<Extract<Errors<C>[keyof Errors<C>], Err.Any>>;

/** The data of a function that can also fail with `E`. */
type FailingData<D, E> =
  D extends Fn.Data<infer A, infer Own, infer M, infer Types> ? Fn.Data<A, Own | E, M, Types> : D;

/**
 * A definition whose calls can also fail with `E`: the errors of the contract it is reached
 * through. A name that several functions share has no signature: its data is that of the
 * functions it stands for, and fails with `E` as theirs does. An event or an error is as it is.
 */
type Failing<F, E> =
  F extends Fn.Fn<infer Name, infer Args, infer A, infer Own, infer M, infer Types>
    ? Fn.Fn<Name, Args, A, Own | E, M, Types>
    : F extends {
          (...args: infer Args): infer D;
          readonly name: infer Name;
          readonly signature?: undefined;
        }
      ? {
          (...args: Args): FailingData<D, E>;
          readonly name: Name;
          readonly signature?: undefined;
        }
      : F;

/**
 * The key of a definition given under `then`. There it would make the record thenable: it is
 * under its kind and its signature, `function then(uint256)`, as a name that two kinds share is
 * in a contract read from an ABI.
 */
type Placed<D> = D extends Fn.Any | Overloaded<string, Fn.Any>
  ? `function ${D["name"]}(${string}`
  : D extends Ev.Any
    ? `event ${string}`
    : `error ${string}`;

/** The definition given under `then`, under its kind and its signature. */
type Then<D> = D extends { readonly then: infer T }
  ? { readonly [K in Placed<T>]: Failing<T, Thrown<D>> }
  : {};

// The key of each definition is its own, and is read from the key alone: a key read from what it
// holds is written wrong in the declarations of a program that extends any contract.
/** Every definition of a record, its functions failing with the errors of the record. */
type Made<D> = {
  readonly [K in keyof D as K extends "then" ? never : K]: Failing<D[K], Thrown<D>>;
} & Then<D> & {};

/** The name a key is of: `transfer` for `transfer`, `transfer(address,uint256)` and `function transfer(…)`. */
type NameOf<Key> = Key extends `${"function" | "event" | "error"} ${infer Name}(${string}`
  ? Name
  : Key extends `${infer Name}(${string}`
    ? Name
    : Key;

/** The keys of a contract and of another: its own that are of no name the other declares, and the other's. */
type Keys<Own, More> =
  | Exclude<
      keyof Own,
      | NameOf<keyof More>
      | `${NameOf<keyof More> & string}(${string}`
      | `${"function" | "event" | "error"} ${NameOf<keyof More> & string}(${string}`
    >
  | keyof More;

/** What is under a key of both: what the other declares, or what the contract had. */
type Under<Own, More, K> = K extends keyof More ? More[K] : K extends keyof Own ? Own[K] : never;

/**
 * The contract that `Contract.extend(base, more)` gives: the definitions of both, and the errors
 * of both as failures of every function. What `more` declares under a name takes the place of
 * what `base` had under it, whatever each is.
 */
export type Extended<Base, More> = Made<{ readonly [K in Keys<Base, More>]: Under<Base, More, K> }>;

/**
 * Functions, events and errors, in one record, each under the key it is given. The errors of
 * the record are failures of every function reached through it.
 *
 * The contract is also a function that takes an address: `Vault(VAULT)` holds each function
 * bound there, `Vault(VAULT).deposit(assets, me)`, and `Vault.deposit` stays the definition.
 */
export const make = <const D extends Any>(definitions: D): At<Made<D>> =>
  Internal.make(definitions as Internal.Definitions) as never;

/**
 * A contract and another, in one: the functions, events and errors of both, and the errors of
 * both as failures of every function. What `more` declares under a name takes the place of what
 * `base` had under that name, and under its signatures. Either is a contract, `Abi.parse`'s,
 * `Abi.fromJson`'s or `Contract.make`'s, a standard, `Contract.extend(Erc20, …)`, or
 * definitions as `Contract.make` takes them. What it gives takes an address, as they do.
 */
export const extend = <const Base extends Any, const More extends Any>(
  base: Base,
  more: More,
): At<Extended<Base, More>> =>
  Internal.extend(base as Internal.Definitions, more as Internal.Definitions) as never;

/**
 * The rules of the functions of a contract, by name: what `Fn.rules` takes for each. A name the
 * contract does not have does not compile, nor a function that writes. A name several functions
 * share is ruled by the signature of each, `"f(uint256)"`: the bare name is refused. Nor does a
 * function named `then`, which a contract holds under its signature: rule it with `Fn.rules`.
 */
export type Rules<C> = {
  readonly [
    K in keyof Functions<C> as K extends "then" | `${"" | "function "}then(${string}` ? never : K
  ]?: C[K & keyof C] extends Fn.Any ? Fn.RulesOf<C[K & keyof C]> : never;
} & {};

// Mapped over the definitions themselves, as `Made` is, the rule worked out in place: mapped over
// `Made<D>`, a generic wrapper's declaration writes `R` where nothing binds it.
/**
 * The definitions `D` made a contract, as `Made` makes them, the functions named in `R` with rules
 * of their own: one said to have no side effects, `{ sideEffects: false }`, reads. Every other
 * definition is as it was.
 */
export type Ruled<D, R> = {
  readonly [K in keyof D as K extends "then" ? never : K]: K extends keyof R
    ? R[K] extends { readonly sideEffects: false }
      ? Failing<D[K], Thrown<D>> extends Fn.Fn<
          infer Name,
          infer Args,
          infer A,
          infer E,
          "nonpayable",
          infer T
        >
        ? Fn.Fn<Name, Args, A, E, "view", T>
        : Failing<D[K], Thrown<D>>
      : Failing<D[K], Thrown<D>>
    : Failing<D[K], Thrown<D>>;
} & Then<D> & {};

/**
 * The same contract, the functions named with rules of their own: each keeps its answers apart
 * from those of the function it was, in a memory of its own. What a rule says takes the place
 * of what the definition said, and inside `cache` field by field: a `capacity` alone keeps the
 * definition's `timeToLive`; `cache: { timeToLive: 0 }` keeps nothing. What it gives is a
 * contract, put at an address like any other. A new memory at each call: call it once, where
 * the contract is defined.
 *
 * In a function generic over the contract, `C` is not known, so neither are its names: only
 * `{}` is taken there. Rule the functions where the contract is known.
 *
 * A nonpayable function said to have no side effects, `{ sideEffects: false }`, reads from
 * then on: its call is an effect, batched, merged and kept like a view's. Under a name several
 * functions share, as its type says, it is still sent: it reads under its signature,
 * `Quoter(QUOTER)["quote(uint256)"](amountIn)`.
 *
 * ```ts
 * const Token = Contract.rules(Erc20, { allowance: { cache: { timeToLive: "1 minute" } } })
 * const Quoter = Contract.rules(QuoterV2, {
 *   quoteExactInputSingle: { sideEffects: false, gas: 500_000n },
 * })
 * ```
 *
 * ```text
 * service   none
 * RPC       none
 * ```
 */
export const rules = <
  const C extends Any,
  const R extends Rules<C> & {
    readonly [K in Exclude<keyof R, keyof Rules<C>>]: never;
  },
>(
  contract: C,
  rules: R,
): At<Ruled<C, R>> => Internal.rules(contract as Internal.Definitions, rules as never) as never;
