/**
 * What a function holds beyond its name: the types of its arguments, of what
 * it returns, and its errors. Plain functions that return a `Result`: a call
 * is encoded and its answer decoded with these.
 */
import { Result } from "effect";
import { bytesOf } from "../../abi/codec/hex.ts";
import { decodeParameters, encodeParameters, type Failed } from "../../abi/codec/parameters.ts";
import type { Type } from "../../abi/Type.ts";
import type { Fields as Written } from "../../abi/types/struct.ts";
import { AbiError } from "../../errors/AbiError.ts";
import type * as Address from "../../primitives/Address.ts";
import * as Hex from "../../primitives/Hex.ts";
import type * as Err from "../Err.ts";
import type * as Fn from "../Fn.ts";
import { fieldsOf, named } from "./fields.ts";

/** The key under which a function holds its definition. */
export const TypeId = "~@ethect/core/Fn";

/** What a function returns: the types, in order, and what a call gives from their values. */
export interface Outputs<out F = unknown> {
  readonly types: ReadonlyArray<Type<any, F>>;
  /** Nothing, the one value there is, or all of them by name. */
  readonly result: (values: ReadonlyArray<unknown>) => unknown;
  /** Why they are not what a function returns, when they are not. */
  readonly refused: AbiError | undefined;
}

/**
 * What a definition says of its reads: how long an answer holds (`cache`). Plain data, made
 * once with the function and frozen: its identity is that of the memory of the function's
 * answers, so a copy that only adds errors keeps it, and `Fn.rules` makes another.
 */
export interface Rules {
  readonly cache?: {
    readonly capacity?: number | undefined;
    readonly timeToLive?: unknown;
  };
  /** The errors of the function `cache` was written on: a revert its rule is given is theirs. */
  readonly errors?: ReadonlyArray<Err.Any>;
}

/**
 * What a function is made of. `F` is what its types of your own fail with: `Fn.Fn` says it of
 * the definition it holds.
 */
export interface Definition<out F = unknown> {
  /** The types of its arguments, in order. */
  readonly inputs: ReadonlyArray<Type<any, F>>;
  readonly outputs: Outputs<F>;
  /** The custom errors a call of it can revert with. */
  readonly errors: ReadonlyArray<Err.Any>;
  /** What it says of its reads. */
  readonly rules: Rules;
}

/** A function that returns nothing: what a node answers is not read. */
export const nothing: Outputs = { types: [], result: () => undefined, refused: undefined };

/** One returned value, a struct included. */
export const one = (type: Type<any, any>): Outputs => ({
  types: [type],
  result: ([value]) => value,
  refused: undefined,
});

/** Several returned values, by name. */
export const several = (outputs: Written): Outputs => {
  const { names, types, refused } = fieldsOf(outputs);
  return { types, result: (values) => named(names, values), refused };
};

/** An `AbiError` of a function says which one. The error of a type of your own is as it is. */
const of = <A>(fn: Fn.Any, result: Result.Result<A, Failed>): Result.Result<A, Failed> =>
  Result.mapError(result, (failure) =>
    failure instanceof AbiError
      ? new AbiError({ message: `${fn.name}: ${failure.message}` })
      : failure,
  );

/** The calldata of a call: the selector, then the arguments. */
export const encodeInput = (
  fn: Fn.Any,
  args: ReadonlyArray<unknown>,
): Result.Result<Hex.Hex, Failed> =>
  of(
    fn,
    Result.map(
      encodeParameters(fn[TypeId].inputs, args),
      (bytes) => `${fn.selector}${Hex.fromBytes(bytes).slice(2)}` as Hex.Hex,
    ),
  );

/**
 * What a function returned, from the bytes a node answered. `to` is the
 * address called, when it is known: it is named where nothing came back.
 */
export const decodeOutput = (
  fn: Fn.Any,
  data: Hex.Hex,
  to?: Address.Address,
): Result.Result<unknown, Failed> => {
  const { types, result, refused } = fn[TypeId].outputs;
  if (refused !== undefined) return of(fn, Result.fail(refused));
  if (types.length === 0) return Result.succeed(undefined);
  if (data === "0x") {
    const where = to ?? "the address called";
    const message = `it returned no data: there may be no contract at ${where}`;
    return of(fn, Result.fail(new AbiError({ message })));
  }
  return of(
    fn,
    Result.flatMap(bytesOf(data), (bytes) => Result.map(decodeParameters(types, bytes), result)),
  );
};
