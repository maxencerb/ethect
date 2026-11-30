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

/** An event field stored in a topic: it can be filtered on. */
export interface Indexed<out T> extends Type<T> {
  readonly indexed: true;
}

/** How a type is laid out in ABI bytes. Found on the schema, by its annotation. */
export interface Layout {
  /** `"uint256"`, `"(address,uint256)[]"` */
  readonly signature: string;
  readonly dynamic: boolean;
  /** In bytes, when the type is static. */
  readonly headSize: number;
  readonly components?: ReadonlyArray<{
    readonly name: string | undefined;
    readonly layout: Layout;
  }>;
}
