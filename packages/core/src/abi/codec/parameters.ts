/**
 * Values to ABI bytes and back, as the arguments of a call are: one tuple of
 * them. Plain functions that return a `Result`: what defines functions, errors
 * and events is built on these.
 *
 * ```text
 * encode   value ── its schema ──▶ plain ABI value ── its layout ──▶ bytes
 * decode   bytes ── its layout ──▶ plain ABI value ── its schema ──▶ value
 * ```
 */
import { Cause, Exit, Result, Schema } from "effect";
import { AbiError } from "../../errors/AbiError.ts";
import type { Component, Type, Value } from "../Type.ts";
import { decode } from "./decode.ts";
import { encode } from "./encode.ts";
import { componentsOf, layoutOf, reasonAmong } from "./layout.ts";

type Types = ReadonlyArray<Type<any>>;

const fail = (message: string) => Result.fail(new AbiError({ message }));

/** `(address,uint256)`: the types as a function's signature lists them. */
export const signatureOf = (types: Types): string =>
  `(${types.map((type) => layoutOf(type).signature).join(",")})`;

/** What a failure calls the types: the one there is, or all of them as a tuple. */
const named = (types: Types): string =>
  types.length === 1 ? layoutOf(types[0]!).signature : signatureOf(types);

/** The types as the components of the tuple they are encoded as, or why one is no Solidity type. */
const tupleOf = (types: Types): Result.Result<ReadonlyArray<Component>, AbiError> => {
  const components = componentsOf(types);
  const reason = reasonAmong(components);
  return reason === undefined ? Result.succeed(components) : fail(reason);
};

/** What a schema refused a value for: its issue, or what a transformation threw. */
const reasonOf = (cause: Cause.Cause<unknown>): string => {
  const error = Cause.squash(cause);
  return error instanceof Error ? error.message : String(error);
};

/** `uint256, value 1 of (address,uint256)`: one of the types, and where it is among them. */
const valueAt = (types: Types, index: number): string =>
  types.length === 1
    ? named(types)
    : `${layoutOf(types[index]!).signature}, value ${index} of ${named(types)}`;

/** The ABI encoding of values, as the arguments of a call. */
export const encodeParameters = (
  types: Types,
  values: ReadonlyArray<unknown>,
): Result.Result<Uint8Array, AbiError> => {
  const components = tupleOf(types);
  if (Result.isFailure(components)) return Result.fail(components.failure);
  if (values.length !== types.length) {
    const taken = types.length === 1 ? "1 value" : `${types.length} values`;
    return fail(`${signatureOf(types)} takes ${taken}, not ${values.length}`);
  }
  const plain: Array<Value> = [];
  for (let index = 0; index < types.length; index++) {
    const exit = Schema.encodeUnknownExit(types[index]!)(values[index]);
    if (Exit.isFailure(exit)) {
      return fail(`Cannot encode ${valueAt(types, index)}: ${reasonOf(exit.cause)}`);
    }
    plain.push(exit.value);
  }
  return Result.succeed(encode(components.success, plain));
};

/** The values ABI bytes hold, one per type. Bytes after the last value are ignored. */
export const decodeParameters = (
  types: Types,
  data: Uint8Array,
): Result.Result<ReadonlyArray<unknown>, AbiError> => {
  const components = tupleOf(types);
  if (Result.isFailure(components)) return Result.fail(components.failure);
  const plain = decode(components.success, data);
  if (Result.isFailure(plain)) return fail(`Cannot decode ${named(types)}: ${plain.failure}`);
  const values: Array<unknown> = [];
  for (let index = 0; index < types.length; index++) {
    const exit = Schema.decodeUnknownExit(types[index]!)(plain.success[index]);
    if (Exit.isFailure(exit)) {
      return fail(`Cannot decode ${valueAt(types, index)}: ${reasonOf(exit.cause)}`);
    }
    values.push(exit.value);
  }
  return Result.succeed(values);
};
