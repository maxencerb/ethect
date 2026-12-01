/**
 * Custom errors: each one a tagged error class, decoded from revert data and
 * caught by its tag.
 */
import { type Cause, Data } from "effect";
import type * as Abi from "../abi/Abi.ts";
import type { Call } from "../call/Call.ts";
import type { Solidity, TypeOf } from "../internal/abi.ts";
import type * as Hex from "../primitives/Hex.ts";
import * as Internal from "./internal/error.ts";
import { fieldsOf } from "./internal/fields.ts";
import { TypeId as FnTypeId } from "./internal/function.ts";
import { selectorOf, signatureOf } from "./internal/signature.ts";
import { written } from "./internal/text.ts";
import type * as Revert from "./Revert.ts";

/** Any custom error. */
export type Any = new (value: any) => { readonly _tag: string };

/** A value of a field as a message shows it: a struct or a list as its text, anything else as it is. */
const shown = (value: unknown): string =>
  typeof value === "object" && value !== null ? written(value) : String(value);

/**
 * A custom error: a tagged error class, decoded from revert data.
 *
 * Its `message` is the error as Solidity writes it, with its values:
 * `ERC20InsufficientBalance(sender: 0x…, balance: 0, needed: 1)`. `new` checks
 * nothing, so an instance built from decoded data cannot throw. The class
 * says what a node knows the error by: its `signature` and its `selector`.
 */
export const make = <const Name extends string, const F extends Abi.Fields>(
  name: Name,
  fields: F & Solidity<F>,
): (new (value: TypeOf<F>) => Cause.YieldableError & TypeOf<F> & { readonly _tag: Name }) & {
  /** `ERC20InsufficientBalance(address,uint256,uint256)` */
  readonly signature: string;
  /** The first four bytes of the hash of the signature: what its revert data starts with. */
  readonly selector: Hex.Hex;
} => {
  const defined = fieldsOf(fields);
  const signature = signatureOf(name, defined.types);
  const definition: Internal.Definition = {
    name,
    signature,
    selector: selectorOf(signature),
    fields: defined,
  };
  return class extends Data.TaggedError(name)<{ readonly [field: string]: unknown }> {
    static readonly [Internal.TypeId] = definition;
    static readonly signature = signature;
    static readonly selector = definition.selector;

    override get message(): string {
      const values = defined.names.map((field) => `${field}: ${shown(this[field])}`);
      return `${name}(${values.join(", ")})`;
    }
  } as never;
};

/**
 * The errors a set of calls declares: those of their functions, each once.
 *
 * The calls are taken as they are, so that calls of different functions give
 * the errors of them all: as one type argument, the errors of the first call
 * would be asked of the others.
 *
 * Its type is written with public names alone, no helper of `src/internal/`:
 * a program that exports what this gives has to be able to name it.
 */
export const of = <const C extends ReadonlyArray<Call<any, any>>>(
  calls: C,
): ReadonlyArray<new (value: any) => C extends ReadonlyArray<Call<any, infer E>> ? E : never> =>
  [...new Set(calls.flatMap((call) => call.fn?.[FnTypeId].errors ?? []))] as never;

/** Revert data as one of these errors, or as a plain revert. It never fails. */
export const decode = <const Errors extends ReadonlyArray<new (value: any) => unknown>>(
  errors: Errors,
  data: Hex.Hex,
): InstanceType<Errors[number]> | Revert.Revert => Internal.decode(errors, data) as never;
