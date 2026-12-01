/**
 * What a Solidity type is: a schema from the type a program uses to the plain
 * ABI value, with how that value is laid out in ABI bytes.
 */
import type { Schema } from "effect";

export { layoutOf } from "./codec/layout.ts";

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

/** Marks one of `Abi`'s own types as a reference type, for the type checker and when a program runs. */
export const reference = <T>(type: Type<T>): Reference<T> =>
  Object.assign(type, { reference: true as const });

/**
 * An event field stored in a topic: it can be filtered on. `T` is what the
 * topic gives: the value of the field, or its hash where Solidity stores no more.
 */
export interface Indexed<out T> extends Type<T> {
  readonly indexed: true;
  /** The type Solidity declares, where the topic holds the hash of its value: the event's signature names it. */
  readonly hashed?: Type<any>;
}

/** One value of a tuple or of a struct: a struct names its own. */
export interface Component {
  readonly name: string | undefined;
  readonly layout: Layout;
}

/** What every layout says, whatever the type. */
interface Laid {
  /** `"uint256"`, `"(address,uint256)[]"` */
  readonly signature: string;
  readonly dynamic: boolean;
  /** The bytes a value takes among the heads: all of it when the type is static, its offset otherwise. */
  readonly headSize: number;
  readonly components?: ReadonlyArray<Component>;
}

/**
 * How a type is laid out in ABI bytes. Found on the schema, by its annotation.
 *
 * `kind` says how the plain value is written: an integer is a `bigint`, an
 * address and bytes are hex, a tuple is an array and a struct an object.
 */
export type Layout =
  | (Laid & { readonly kind: "address" | "bool" | "bytes" | "string" })
  | (Laid & { readonly kind: "uint" | "int"; readonly bits: number })
  | (Laid & { readonly kind: "fixedBytes"; readonly size: number })
  /** `length` is absent for `T[]`. */
  | (Laid & { readonly kind: "array"; readonly item: Layout; readonly length: number | undefined })
  | (Laid & { readonly kind: "tuple"; readonly components: ReadonlyArray<Component> })
  /** Not a Solidity type: every use of it fails with `reason`. */
  | (Laid & { readonly kind: "invalid"; readonly reason: string });
