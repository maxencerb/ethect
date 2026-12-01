/**
 * What a Solidity type is: a schema from the type a program uses to the plain
 * ABI value, with how that value is laid out in ABI bytes.
 */
import type { Reference, Type } from "./Abi.ts";

// The four types a program names are declared in the file of their module, `Abi`: a
// declaration names a type through the file that declares it.
export type { Indexed, Reference, Type, Value } from "./Abi.ts";
export { layoutOf } from "./codec/layout.ts";

/** Marks one of `Abi`'s own types as a reference type, for the type checker and when a program runs. */
export const reference = <T>(type: Type<T>): Reference<T> =>
  Object.assign(type, { reference: true as const });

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
