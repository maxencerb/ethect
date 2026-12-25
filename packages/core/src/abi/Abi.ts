/**
 * Solidity types as codecs, and the encoding and decoding of their values.
 *
 * A type is a value of its own, with no Schema in it: a program that only
 * encodes and decodes ships no Schema. `Abi.schema(type)` gives the Schema of
 * a type when one is wanted, and `Abi.fromSchema` makes a type of a Schema
 * built on one.
 */
import type { Effect, Pipeable } from "effect";
import { Result } from "effect";
import type { AbiError } from "../errors/AbiError.ts";
import type { ErrorOf, Values } from "../internal/abi.ts";
import * as Hex from "../primitives/Hex.ts";
import { bytesOf } from "./codec/hex.ts";
import { encodePacked as packed } from "./codec/packed.ts";
import { decodeParameters, effectOf, encodeParameters, resultOf } from "./codec/parameters.ts";
import { type Codec, TypeId } from "./Type.ts";

type Types = ReadonlyArray<Type<any, any>>;

export { AbiError as Error } from "../errors/AbiError.ts";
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
export { map, mapOrFail } from "./types/map.ts";
export { oneOf } from "./types/oneOf.ts";
export { struct } from "./types/struct.ts";
export { tuple } from "./types/tuple.ts";
export { fromSchema, schema } from "./schema.ts";

/** What every ABI value is, before a type gives it a nicer type. */
export type Value =
  | bigint
  | boolean
  | string // an address, bytes as hex, or text
  | ReadonlyArray<Value>
  | { readonly [name: string]: Value };

/**
 * A Solidity type: how a `T` is checked and written as a plain ABI value, and
 * laid out in bytes. It is no Schema: `Abi.schema(type)` gives its Schema.
 *
 * `E` is what a type of your own fails with, `Abi.mapOrFail`'s: encoding and
 * decoding a value of it fail with `E` beside an `AbiError`. It is `never` for
 * every type `Abi` gives, and for a type made with `Abi.map`.
 */
export interface Type<out T, out E = never> extends Pipeable.Pipeable {
  /** Its codec: read by the library. */
  readonly [TypeId]: Codec<T, E>;
}

/**
 * A type whose values a topic cannot hold: a `string`, `bytes`, an array, a
 * tuple or a struct, which Solidity calls reference types. As an indexed field
 * of an event, a topic holds the hash of its value.
 *
 * `Abi` gives its own with the mark. A type mapped from one is a new type,
 * which does not have it.
 */
export interface Reference<out T, out E = never> extends Type<T, E> {
  readonly reference: true;
}

/**
 * An event field stored in a topic: it can be filtered on. `T` is what the
 * topic gives: the value of the field, or its hash where Solidity stores no more.
 */
export interface Indexed<out T, out E = never> extends Type<T, E> {
  readonly indexed: true;
  /**
   * The type Solidity declares, where the topic holds the hash of its value: the event's signature
   * names it.
   */
  readonly hashed?: Type<any, any>;
}

/** The fields of a struct, an error or an event, by name and in order. */
export type Fields = { readonly [name: string]: Type<any, any> };

/** One type, or a list of them. A type is never an array. */
const isList = (types: Type<any, any> | Types): types is Types => Array.isArray(types);

/** The encoding of a value, or of several. */
const bytesAsHex = (types: Type<any, any> | Types, values: unknown) =>
  // values that are no list count as one: there are then too few, or too many
  Result.map(
    isList(types)
      ? encodeParameters(types, Array.isArray(values) ? values : [values])
      : encodeParameters([types], [values]),
    Hex.fromBytes,
  );

/**
 * The ABI encoding of a value, or of several, as `abi.encode` gives it.
 *
 * ```text
 * Abi.encode(Abi.uint256, 1n)                         abi.encode(x)
 * Abi.encode([Abi.uint256, Abi.string], [1n, "one"])  abi.encode(a, b)
 * ```
 *
 * What a value may be is said by the type alone: without `NoInfer`, `"1234"`
 * would pass for a `bytes`, as one more string beside `0x${string}`. A type of
 * your own that refuses a value fails with its own error, beside `AbiError`.
 */
export const encode: {
  /** The ABI encoding of a value, `abi.encode(x)`: `Abi.encode(Abi.uint256, 1n)`. */
  <T, E>(type: Type<T, E>, value: NoInfer<T>): Effect.Effect<Hex.Hex, AbiError | E>;
  /** That of several, `abi.encode(a, b)`: `Abi.encode([Abi.uint256, Abi.string], [1n, "one"])`. */
  <const Items extends Types>(
    types: Items,
    values: NoInfer<Values<Items>>,
  ): Effect.Effect<Hex.Hex, AbiError | ErrorOf<Items>>;
} = (types: Type<any, any> | Types, values: unknown): Effect.Effect<Hex.Hex, any> =>
  effectOf(() => bytesAsHex(types, values));

/**
 * {@link encode} as a `Result`, for code that is no effect: a hash taken in a render, a table
 * built when a file loads. It takes the same types and values, and fails with the same errors. It
 * does not encode what a function returns: the `Result` is what it gives.
 *
 * ```ts
 * const data = Abi.encodeResult(Abi.uint256, 1n) // Result<Hex, AbiError>
 * ```
 *
 * A function you gave to `Abi.map` that throws throws here: there is no effect to hold it.
 */
export const encodeResult: {
  /** {@link encode} as a `Result`, for code that is no effect. */
  <T, E>(type: Type<T, E>, value: NoInfer<T>): Result.Result<Hex.Hex, AbiError | E>;
  /** {@link encode} of several values as a `Result`, for code that is no effect. */
  <const Items extends Types>(
    types: Items,
    values: NoInfer<Values<Items>>,
  ): Result.Result<Hex.Hex, AbiError | ErrorOf<Items>>;
} = (types: Type<any, any> | Types, values: unknown): Result.Result<Hex.Hex, any> =>
  resultOf(bytesAsHex(types, values));

/**
 * Values packed as `abi.encodePacked` packs them: each in the bytes its type takes, with no
 * padding, no offset and no length. What Solidity hashes for a Merkle leaf or a salt.
 *
 * ```text
 * Abi.encodePacked([Abi.address, Abi.uint256], [owner, 1n])   abi.encodePacked(owner, id)
 * ```
 *
 * What Solidity does not pack fails: a struct, and an array of strings, of bytes or of arrays of
 * any length. The bytes do not say where a value ends, so they cannot be decoded, and two texts
 * side by side can be packed as two others are: `("a", "bc")` and `("ab", "c")`.
 */
export const encodePacked = <const Items extends Types>(
  types: Items,
  values: NoInfer<Values<Items>>,
): Effect.Effect<Hex.Hex, AbiError | ErrorOf<Items>> =>
  effectOf(() => packed(types, values)) as Effect.Effect<Hex.Hex, AbiError | ErrorOf<Items>>;

/**
 * {@link encodePacked} as a `Result`, for code that is no effect: the leaves of a tree, made in a
 * loop. A function you gave to `Abi.map` that throws throws here.
 */
export const encodePackedResult = <const Items extends Types>(
  types: Items,
  values: NoInfer<Values<Items>>,
): Result.Result<Hex.Hex, AbiError | ErrorOf<Items>> =>
  resultOf(packed(types, values)) as Result.Result<Hex.Hex, AbiError | ErrorOf<Items>>;

const decoded = (types: Type<any, any> | Types, data: Hex.Hex) =>
  Result.flatMap(bytesOf(data), (bytes) =>
    isList(types)
      ? decodeParameters(types, bytes)
      : Result.map(decodeParameters([types], bytes), ([value]) => value),
  );

/**
 * The value ABI-encoded bytes hold, or the values, as `abi.decode` reads them.
 *
 * ```text
 * Abi.decode(Abi.string, data)                 abi.decode(data, (string))
 * Abi.decode([Abi.uint256, Abi.string], data)  abi.decode(data, (uint256, string))
 * ```
 */
export const decode: {
  /** The value ABI-encoded bytes hold, `abi.decode(data, (string))`: `Abi.decode(Abi.string, data)`. */
  <T, E>(type: Type<T, E>, data: Hex.Hex): Effect.Effect<T, AbiError | E>;
  /** The values they hold, in order: `Abi.decode([Abi.uint256, Abi.string], data)`. */
  <const Items extends Types>(
    types: Items,
    data: Hex.Hex,
  ): Effect.Effect<Values<Items>, AbiError | ErrorOf<Items>>;
} = (types: Type<any, any> | Types, data: Hex.Hex): Effect.Effect<any, any> =>
  effectOf(() => decoded(types, data));

/**
 * {@link decode} as a `Result`, for code that is no effect: a value shown in a render, a list of
 * logs read in a loop. It reads as strictly, and fails with the same errors.
 *
 * ```ts
 * const name = Abi.decodeResult(Abi.string, data) // Result<string, AbiError>
 * ```
 *
 * A function you gave to `Abi.map` that throws throws here: there is no effect to hold it.
 */
export const decodeResult: {
  /** {@link decode} as a `Result`, for code that is no effect. */
  <T, E>(type: Type<T, E>, data: Hex.Hex): Result.Result<T, AbiError | E>;
  /** {@link decode} of several values as a `Result`, for code that is no effect. */
  <const Items extends Types>(
    types: Items,
    data: Hex.Hex,
  ): Result.Result<Values<Items>, AbiError | ErrorOf<Items>>;
} = (types: Type<any, any> | Types, data: Hex.Hex): Result.Result<any, any> =>
  resultOf(decoded(types, data));
