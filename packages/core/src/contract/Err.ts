/**
 * Custom errors: each one a tagged error class, decoded from revert data and
 * caught by its tag.
 */
import type * as Abi from "../abi/Abi.ts";
import type * as Call from "../call/Call.ts";
import type { Solidity, TypeOf } from "../internal/abi.ts";
import { todoSync } from "../internal/todo.ts";
import type * as Hex from "../primitives/Hex.ts";
import type * as Revert from "./Revert.ts";

/** Any custom error. */
export type Any = new (value: any) => { readonly _tag: string };

/** A custom error: a tagged error class, decoded from revert data. */
export const make: <const Name extends string, const F extends Abi.Fields>(
  name: Name,
  fields: F & Solidity<F>,
) => new (value: TypeOf<F>) => TypeOf<F> & { readonly _tag: Name } = () => todoSync("Err.make");

/** The errors a set of calls declares. */
export const of: <E>(
  calls: ReadonlyArray<Call.Call<unknown, E>>,
) => ReadonlyArray<new (value: any) => E> = () => todoSync("Err.of");

/** Revert data as one of these errors, or as a plain revert. */
export const decode: <const Errors extends ReadonlyArray<new (value: any) => unknown>>(
  errors: Errors,
  data: Hex.Hex,
) => InstanceType<Errors[number]> | Revert.Revert = () => todoSync("Err.decode");
