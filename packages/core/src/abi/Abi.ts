/**
 * Solidity types as schemas, and the encoding and decoding of their values.
 *
 * A type is an Effect `Schema`: a custom one is a transformation of the type
 * it is stored as, declared where it is used.
 */
import { type Effect, Schema } from "effect";
import type { AbiError } from "../errors/AbiError.ts";
import type { Solidity, TypeOf, Unconstructed, Values } from "../internal/abi.ts";
import { todo, todoSync } from "../internal/todo.ts";
import type * as Address from "../primitives/Address.ts";
import type * as Hex from "../primitives/Hex.ts";
import type { Indexed, Type } from "./Type.ts";

export { fromJson } from "./json/fromJson.ts";
export { parse } from "./parse/abi.ts";
export type { Indexed, Type } from "./Type.ts";

/** The fields of a struct, an error or an event, by name and in order. */
export type Fields = { readonly [name: string]: Type<any> };

/** A type a later package builds: every use of it fails. */
const pending = <T>(name: string): Type<T> =>
  Schema.Never.annotate({ expected: `${name}, which is not implemented yet` });

export const address: Type<Address.Address> = pending("Abi.address");
export const bool: Type<boolean> = pending("Abi.bool");
export const string: Type<string> = pending("Abi.string");
export const bytes: Type<Hex.Hex> = pending("Abi.bytes");
export const bytes4: Type<Hex.Hex> = pending("Abi.bytes4");
export const bytes32: Type<Hex.Hex> = pending("Abi.bytes32");
export const uint8: Type<number> = pending("Abi.uint8");
export const uint32: Type<number> = pending("Abi.uint32");
export const uint112: Type<bigint> = pending("Abi.uint112");
export const uint128: Type<bigint> = pending("Abi.uint128");
export const uint256: Type<bigint> = pending("Abi.uint256");
export const int24: Type<number> = pending("Abi.int24");

/** `T[]`, or `T[length]`. */
export const array: <T>(item: Type<T>, length?: number) => Type<ReadonlyArray<T>> = () =>
  todoSync("Abi.array");

/** Unnamed components, as a readonly tuple. */
export const tuple: <const Items extends ReadonlyArray<Type<any>>>(
  items: Items,
) => Type<Values<Items>> = () => todoSync("Abi.tuple");

/** Named components, as a readonly object. The order of the fields is the order they are written in. */
export const struct: <const F extends Fields>(fields: F & Solidity<F>) => Type<TypeOf<F>> = () =>
  todoSync("Abi.struct");

/** A struct as a class, to add methods to. */
export const Class: <Self>(
  name: string,
) => <const F extends Fields>(
  fields: F & Solidity<F>,
) => (new (value: TypeOf<F>) => TypeOf<F>) & Unconstructed<Type<Self>> = () => () =>
  todoSync("Abi.Class");

/** Marks an event field as stored in a topic. */
export const indexed: <T>(type: Type<T>) => Indexed<T> = () => todoSync("Abi.indexed");

/** The ABI encoding of a value. */
export const encode: <T>(type: Type<T>, value: T) => Effect.Effect<Hex.Hex, AbiError> = () =>
  todo("Abi.encode");

/** The value ABI-encoded bytes hold. */
export const decode: <T>(type: Type<T>, data: Hex.Hex) => Effect.Effect<T, AbiError> = () =>
  todo("Abi.decode");
