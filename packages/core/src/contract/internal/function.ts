/**
 * What a function holds beyond its name: the types of its arguments, of what
 * it returns, and its errors. Plain functions that return a `Result`: a call
 * is encoded and its answer decoded with these.
 */
import { Result } from "effect";
import { bytesOf } from "../../abi/codec/hex.ts";
import { decodeParameters, encodeParameters } from "../../abi/codec/parameters.ts";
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
export interface Outputs {
  readonly types: ReadonlyArray<Type<any>>;
  /** Nothing, the one value there is, or all of them by name. */
  readonly result: (values: ReadonlyArray<unknown>) => unknown;
  /** Why they are not what a function returns, when they are not. */
  readonly refused: AbiError | undefined;
}

/** What a function is made of. */
export interface Definition {
  /** The types of its arguments, in order. */
  readonly inputs: ReadonlyArray<Type<any>>;
  readonly outputs: Outputs;
  /** The custom errors a call of it can revert with. */
  readonly errors: ReadonlyArray<Err.Any>;
}

/** A function that returns nothing: what a node answers is not read. */
export const nothing: Outputs = { types: [], result: () => undefined, refused: undefined };

/** One returned value, a struct included. */
export const one = (type: Type<any>): Outputs => ({
  types: [type],
  result: ([value]) => value,
  refused: undefined,
});

/** Several returned values, by name. */
export const several = (outputs: Written): Outputs => {
  const { names, types, refused } = fieldsOf(outputs);
  return { types, result: (values) => named(names, values), refused };
};

/** A failure of a function says which one. */
const of = <A>(fn: Fn.Any, result: Result.Result<A, AbiError>): Result.Result<A, AbiError> =>
  Result.mapError(result, ({ message }) => new AbiError({ message: `${fn.name}: ${message}` }));

/** The calldata of a call: the selector, then the arguments. */
export const encodeInput = (
  fn: Fn.Any,
  args: ReadonlyArray<unknown>,
): Result.Result<Hex.Hex, AbiError> =>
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
): Result.Result<unknown, AbiError> => {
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
