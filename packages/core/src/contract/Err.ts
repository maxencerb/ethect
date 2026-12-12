/**
 * Custom errors: each one a tagged error class, decoded from revert data and
 * caught by its tag. Each class is its own Schema.
 */
import { type Cause, Predicate, Schema } from "effect";
import type * as Abi from "../abi/Abi.ts";
import type { Call } from "../call/Call.ts";
import type { Solidity, TypeOf } from "../internal/abi.ts";
import type * as Hex from "../primitives/Hex.ts";
import * as Internal from "./internal/error.ts";
import { errorsOf } from "./internal/call.ts";
import { fieldsOf } from "./internal/fields.ts";
import { selectorOf, signatureOf } from "./internal/signature.ts";
import { written as text } from "./internal/text.ts";
import { written } from "./internal/written.ts";
import type * as Fn from "./Fn.ts";
import type * as Revert from "./Revert.ts";

/** Any custom error. */
export type Any = new (value: any) => { readonly _tag: string };

/** A value of a field as a message shows it: a struct or a list as its text, anything else as it is. */
const shown = (value: unknown): string =>
  typeof value === "object" && value !== null ? text(value) : String(value);

/** An instance of a custom error: its fields, its tag, and what an error has. */
export type Instance<Name extends string, F extends Abi.Fields> = Cause.YieldableError &
  TypeOf<F> & { readonly _tag: Name };

/**
 * A custom error class, and its Schema. Its fields are written by their Solidity types: a
 * `uint` as a decimal string in JSON, an `address` in EIP-55, read in any case.
 */
export interface Class<Name extends string, F extends Abi.Fields> extends Schema.Class<
  Instance<Name, F>,
  Schema.TaggedStruct<Name, F>,
  Cause.YieldableError
> {
  /** `ERC20InsufficientBalance(address,uint256,uint256)` */
  readonly signature: string;
  /** The first four bytes of the hash of the signature: what its revert data starts with. */
  readonly selector: Hex.Hex;
}

/**
 * Any custom error class, as a Schema that needs no service: what
 * `Tx.Reverted.schema` takes. `Err.make` gives one, and so does `Err.of`.
 */
export type Listed = Schema.Top &
  (new (value: any) => { readonly _tag: string }) & {
    readonly DecodingServices: never;
    readonly EncodingServices: never;
  };

/**
 * A custom error class that calls declare, as `Err.of` gives it: its Schema, and a class of
 * `E`. The class comes last: it is what `InstanceType` reads.
 */
export type Declared<E> = Schema.Codec<E, { readonly _tag: string }> & (new (value: any) => E);

/** The fields given, without the tag: a field named `_tag` is not kept. */
const untagged = (value: object): { readonly [field: string]: unknown } =>
  Object.fromEntries(Object.entries(value).filter(([field]) => field !== "_tag"));

/**
 * A custom error: a tagged error class, decoded from revert data. The class is
 * its Schema.
 *
 * Its `message` is the error as Solidity writes it, with its values:
 * `ERC20InsufficientBalance(sender: 0x…, balance: 0, needed: 1)`. `new` checks
 * nothing, so an instance built from decoded data cannot throw. The class
 * says what a node knows the error by: its `signature` and its `selector`.
 *
 * A field named `_tag` is dropped: the tag is the error's name.
 */
export const make = <const Name extends string, const F extends Abi.Fields>(
  name: Name,
  fields: F & Solidity<F>,
): Class<Name, F> => {
  const defined = fieldsOf(fields);
  const signature = signatureOf(name, defined.types);
  const definition: Internal.Definition = {
    name,
    signature,
    selector: selectorOf(signature),
    fields: defined,
  };
  const own = Object.fromEntries(
    Object.entries(untagged(fields)).map(([field, type]) => [
      field,
      written(type as Abi.Type<any>),
    ]),
  ) as Schema.Struct.Fields;
  return class extends Schema.TaggedError<any>()(name, own) {
    static readonly [Internal.TypeId] = definition;
    static readonly signature = signature;
    static readonly selector = definition.selector;

    /** Checks nothing: with fields of their types, `new` never throws. */
    constructor(value: object, options?: Schema.MakeOptions) {
      super(untagged(value) as never, { ...options, disableChecks: true });
    }

    override get message(): string {
      const values = defined.names.map((field) => `${field}: ${shown(this[field])}`);
      return `${name}(${values.join(", ")})`;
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
 * Each is a class and its Schema: `Tx.Reverted.schema(Err.of(calls))`. Its type
 * is written with public names alone, no helper of `src/internal/`: a program
 * that exports what this gives has to be able to name it.
 */
export const of = <const C extends ReadonlyArray<Call<any, any>>>(
  calls: C,
): ReadonlyArray<
  Declared<
    C[number] extends infer U
      ? U extends { readonly data: Fn.Data<any, infer E, any> }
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

/** Revert data as one of these errors, or as a plain revert. It never fails. */
export const decode = <const Errors extends ReadonlyArray<new (value: any) => unknown>>(
  errors: Errors,
  data: Hex.Hex,
): InstanceType<Errors[number]> | Revert.Revert => Internal.decode(errors, data) as never;
