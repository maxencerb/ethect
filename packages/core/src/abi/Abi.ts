/**
 * Solidity types as schemas, and the encoding and decoding of their values.
 *
 * A type is an Effect `Schema`: a custom one is a transformation of the type
 * it is stored as, declared where it is used.
 */
import { Effect, Result, type Schema } from "effect";
import type { AbiError } from "../errors/AbiError.ts";
import type { Values } from "../internal/abi.ts";
import * as Hex from "../primitives/Hex.ts";
import { bytesOf } from "./codec/hex.ts";
import { decodeParameters, encodeParameters } from "./codec/parameters.ts";

type Types = ReadonlyArray<Type<any>>;

export { fromJson } from "./json/fromJson.ts";
export type { FromJson } from "./json/types.ts";
export { parse } from "./parse/abi.ts";
export { array } from "./types/array.ts";
export { Class } from "./types/Class.ts";
export { bool, string } from "./types/elementary.ts";
export * from "./types/fixedBytes.ts";
export { address, bytes } from "./types/hex.ts";
export { indexed } from "./types/indexed.ts";
export * from "./types/integers.ts";
export { struct } from "./types/struct.ts";
export { tuple } from "./types/tuple.ts";

/** What every ABI value is, before a schema gives it a nicer type. */
export type Value =
  | bigint
  | boolean
  | string // an address, bytes as hex, or text
  | ReadonlyArray<Value>
  | { readonly [name: string]: Value };

/** A Solidity type. A schema from the type you use to the plain ABI value. */
export interface Type<out T> extends Schema.Codec<T, Value> {}

/**
 * A type whose values a topic cannot hold: a `string`, `bytes`, an array, a
 * tuple or a struct, which Solidity calls reference types. As an indexed field
 * of an event, a topic holds the hash of its value.
 *
 * `Abi` gives its own with the mark. A transformation of one is a new type,
 * which does not have it.
 */
export interface Reference<out T> extends Type<T> {
  readonly reference: true;
}

/**
 * An event field stored in a topic: it can be filtered on. `T` is what the
 * topic gives: the value of the field, or its hash where Solidity stores no more.
 */
export interface Indexed<out T> extends Type<T> {
  readonly indexed: true;
  /** The type Solidity declares, where the topic holds the hash of its value: the event's signature names it. */
  readonly hashed?: Type<any>;
}

/** The fields of a struct, an error or an event, by name and in order. */
export type Fields = { readonly [name: string]: Type<any> };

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
