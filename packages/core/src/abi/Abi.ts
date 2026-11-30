/**
 * Solidity types as schemas, and the encoding and decoding of their values.
 *
 * A type is an Effect `Schema`: a custom one is a transformation of the type
 * it is stored as, declared where it is used.
 */
import { Effect, Result } from "effect";
import type { AbiError } from "../errors/AbiError.ts";
import * as Hex from "../primitives/Hex.ts";
import { bytesOf } from "./codec/hex.ts";
import { decodeParameters, encodeParameters } from "./codec/parameters.ts";
import type { Type } from "./Type.ts";

export { fromJson } from "./json/fromJson.ts";
export { parse } from "./parse/abi.ts";
export type { Indexed, Type } from "./Type.ts";
export { array } from "./types/array.ts";
export { Class } from "./types/Class.ts";
export { bool, string } from "./types/elementary.ts";
export * from "./types/fixedBytes.ts";
export { address, bytes } from "./types/hex.ts";
export { indexed } from "./types/indexed.ts";
export * from "./types/integers.ts";
export { type Fields, struct } from "./types/struct.ts";
export { tuple } from "./types/tuple.ts";

/**
 * The ABI encoding of a value, as `abi.encode` gives it.
 *
 * What a value may be is said by the type alone: without `NoInfer`, `"1234"`
 * would pass for a `bytes`, as one more string beside `0x${string}`.
 */
export const encode = <T>(type: Type<T>, value: NoInfer<T>): Effect.Effect<Hex.Hex, AbiError> =>
  Effect.fromResult(Result.map(encodeParameters([type], [value]), Hex.fromBytes));

/** The value ABI-encoded bytes hold, as `abi.decode` reads it. */
export const decode = <T>(type: Type<T>, data: Hex.Hex): Effect.Effect<T, AbiError> =>
  Effect.fromResult(
    Result.flatMap(bytesOf(data), (bytes) =>
      Result.map(decodeParameters([type], bytes), ([value]) => value as T),
    ),
  );
