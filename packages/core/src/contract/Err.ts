/**
 * Custom errors: each one a tagged error class, decoded from revert data and
 * caught by its tag. No class is a Schema: `Err.schema(Paused)` is the Schema
 * of one, built when it is asked for.
 */
import { type Cause, Data, Predicate } from "effect";
import type * as Abi from "../abi/Abi.ts";
import type { Call } from "../call/Call.ts";
import type { ErrorFieldsOf, Solidity } from "../internal/abi.ts";
import type * as Hex from "../primitives/Hex.ts";
import { said } from "./internal/asked.ts";
import * as Internal from "./internal/error.ts";
import { errorsOf } from "./internal/call.ts";
import { errorFieldsOf } from "./internal/fields.ts";
import { selectorOf, signatureOf } from "./internal/signature.ts";
import { shown } from "./internal/text.ts";
import type * as Fn from "./Fn.ts";
import type * as Revert from "./Revert.ts";

/** Any custom error. */
export type Any = new (value: any) => { readonly _tag: string };

/**
 * An instance of a custom error: its fields, its tag, and what an error has. A field named
 * `_tag` is not kept: the tag is the error's name. A field named `message` that is no
 * `Abi.string` is under `message_`, or `message__` when the error has a `message_` too: the
 * message is the error in words.
 */
export type Instance<Name extends string, F extends Abi.Fields> = Cause.YieldableError &
  ErrorFieldsOf<{ readonly [K in keyof F as K extends "_tag" ? never : K]: F[K] }> & {
    readonly _tag: Name;
  };

/**
 * A custom error class. It is no Schema: `Err.schema(C)` is its Schema, which writes its
 * fields by their Solidity types: a `uint` as a decimal string in JSON, an `address` in EIP-55,
 * read in any case.
 */
export interface Class<Name extends string, F extends Abi.Fields> {
  new (value: ErrorFieldsOf<F>): Instance<Name, F>;
  /** `ERC20InsufficientBalance(address,uint256,uint256)` */
  readonly signature: string;
  /** The first four bytes of the hash of the signature: what its revert data starts with. */
  readonly selector: Hex.Hex;
}

/**
 * A custom error class that calls declare, as `Err.of` gives it: what `Err.schema` takes.
 * `Err.make` gives one.
 */
export interface Declared<out E> {
  new (value: any): E;
  /** `ERC20InsufficientBalance(address,uint256,uint256)` */
  readonly signature: string;
  /** The first four bytes of the hash of the signature: what its revert data starts with. */
  readonly selector: Hex.Hex;
}

/** The fields given, without the tag: a field named `_tag` is not kept. */
const untagged = (value: object): { readonly [field: string]: unknown } =>
  Object.fromEntries(Object.entries(value).filter(([field]) => field !== "_tag"));

/**
 * A custom error: a tagged error class, decoded from revert data. It is no
 * Schema: `Err.schema` gives its Schema.
 *
 * Its `message` is the error as Solidity writes it, with its values:
 * `ERC20InsufficientBalance(sender: 0x…, balance: 0, needed: 1)`. `new` checks
 * nothing, so an instance built from decoded data cannot throw. The class
 * says what a node knows the error by: its `signature` and its `selector`.
 *
 * The error of a read says which read it was: `borrow(5) at 0x… reverted: Paused()`.
 *
 * A field named `_tag` is dropped: the tag is the error's name. A field named `message` is the
 * message when it is an `Abi.string`. Of another type, as the bytes of an error a router
 * passes on, it is under `message_`, or `message__` when the error has a `message_` too.
 */
export const make = <const Name extends string, const F extends Abi.Fields>(
  name: Name,
  fields: F & Solidity<F>,
): Class<Name, F> => {
  const defined = errorFieldsOf(fields);
  const signature = signatureOf(name, defined.types);
  const definition: Internal.Definition = {
    name,
    signature,
    selector: selectorOf(signature),
    fields: defined,
  };
  return class extends Data.TaggedError(name)<any> {
    static readonly [Internal.TypeId] = definition;
    static readonly signature = signature;
    static readonly selector = definition.selector;

    constructor(value: object) {
      super(untagged(value));
    }

    override get message(): string {
      const values = defined.names.map((field) => `${field}: ${shown(this[field])}`);
      return said(this, `${name}(${values.join(", ")})`);
    }
  } as never;
};

/**
 * The errors a set of calls declares: those of their functions, each once.
 * Raw calls declare none.
 *
 * The calls are taken as they are, so that calls of different functions give
 * the errors of them all: as one type argument, the errors of the first call
 * would be asked of the others.
 *
 * Each is a class: `Tx.Reverted.schema(Err.of(calls).map(Err.schema))` takes their Schemas. Its type
 * is written with public names alone, no helper of `src/internal/`: a program
 * that exports what this gives has to be able to name it.
 */
export const of = <const C extends ReadonlyArray<Call<any, any, any>>>(
  calls: C,
): ReadonlyArray<
  Declared<
    C[number] extends infer U
      ? U extends { readonly data: Fn.Data<any, infer E, any, any> }
        ? E
        : never
      : never
  >
> => [...new Set(calls.flatMap(errorsOf))] as never;

/**
 * Whether a definition is an error class `Err.make` built: what tells it from a function or an
 * event in a contract read from an ABI that is not `as const`.
 */
export const is = (definition: unknown): definition is Any =>
  Predicate.hasProperty(definition, Internal.TypeId);

export { schema, type Schemable } from "./internal/schema.ts";

/** Revert data as one of these errors, or as a plain revert. It never fails. */
export const decode = <const Errors extends ReadonlyArray<new (value: any) => unknown>>(
  errors: Errors,
  data: Hex.Hex,
): InstanceType<Errors[number]> | Revert.Revert => Internal.decode(errors, data) as never;
