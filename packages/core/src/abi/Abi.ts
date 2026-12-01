/**
 * Solidity types as schemas, and the encoding and decoding of their values.
 *
 * A type is an Effect `Schema`: a custom one is a transformation of the type
 * it is stored as, declared where it is used.
 */
import { Effect, Result } from "effect";
import type { AbiError } from "../errors/AbiError.ts";
import type { Values } from "../internal/abi.ts";
import * as Hex from "../primitives/Hex.ts";
import { bytesOf } from "./codec/hex.ts";
import { decodeParameters, encodeParameters } from "./codec/parameters.ts";
import type { Type } from "./Type.ts";

type Types = ReadonlyArray<Type<any>>;

export { fromJson } from "./json/fromJson.ts";
export { parse } from "./parse/abi.ts";
export type { Indexed, Reference, Type, Value } from "./Type.ts";
export { array } from "./types/array.ts";
export { Class } from "./types/Class.ts";
export { bool, string } from "./types/elementary.ts";
export * from "./types/fixedBytes.ts";
export { address, bytes } from "./types/hex.ts";
export { indexed } from "./types/indexed.ts";
export * from "./types/integers.ts";
export { type Fields, struct } from "./types/struct.ts";
export { tuple } from "./types/tuple.ts";

/** One type, or a list of them. A type is a schema, never an array. */
const isList = (types: Type<any> | Types): types is Types => Array.isArray(types);

/**
 * The ABI encoding of a value, or of several, as `abi.encode` gives it.
 *
 * ```text
 * Abi.encode(Abi.uint256, 1n)                         abi.encode(x)
 * Abi.encode([Abi.uint256, Abi.string], [1n, "one"])  abi.encode(a, b)
 * ```
 *
 * What a value may be is said by the type alone: without `NoInfer`, `"1234"`
 * would pass for a `bytes`, as one more string beside `0x${string}`.
 */
export const encode: {
  <T>(type: Type<T>, value: NoInfer<T>): Effect.Effect<Hex.Hex, AbiError>;
  <const Items extends Types>(
    types: Items,
    values: NoInfer<Values<Items>>,
  ): Effect.Effect<Hex.Hex, AbiError>;
} = (types: Type<any> | Types, values: unknown) => {
  // values that are no list count as one: there are then too few, or too many
  const encoded = isList(types)
    ? encodeParameters(types, Array.isArray(values) ? values : [values])
    : encodeParameters([types], [values]);
  return Effect.fromResult(Result.map(encoded, Hex.fromBytes));
};

/**
 * The value ABI-encoded bytes hold, or the values, as `abi.decode` reads them.
 *
 * ```text
 * Abi.decode(Abi.string, data)                 abi.decode(data, (string))
 * Abi.decode([Abi.uint256, Abi.string], data)  abi.decode(data, (uint256, string))
 * ```
 */
export const decode: {
  <T>(type: Type<T>, data: Hex.Hex): Effect.Effect<T, AbiError>;
  <const Items extends Types>(types: Items, data: Hex.Hex): Effect.Effect<Values<Items>, AbiError>;
} = (types: Type<any> | Types, data: Hex.Hex): Effect.Effect<any, AbiError> =>
  Effect.fromResult(
    Result.flatMap(bytesOf(data), (bytes) =>
      isList(types)
        ? decodeParameters(types, bytes)
        : Result.map(decodeParameters([types], bytes), ([value]) => value),
    ),
  );
