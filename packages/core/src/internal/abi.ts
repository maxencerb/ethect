import type { Indexed, Type } from "../abi/Type.ts";

/**
 * The fields of a struct as they are, or a message no value satisfies where a
 * key reads as a number: such a key would jump the order the fields are
 * written in.
 */
export type Solidity<F> = {
  readonly [K in keyof F]: K extends number | `${number}`
    ? "A field is named by a Solidity identifier"
    : F[K];
};

/**
 * What a struct of these fields is in TypeScript.
 *
 * It ends with `& {}` so that it is shown, and written in the declarations a
 * program emits, as the object it is and not under its name: a struct reads
 * `{ readonly maker: Address; readonly amount: bigint }`, and a program that
 * exports one needs no type of this file, which nothing outside the package
 * can name.
 */
export type TypeOf<F> = {
  readonly [K in keyof F]: F[K] extends Type<infer T> ? T : never;
} & {};

/** What a tuple of these types is in TypeScript. */
export type Values<Items> = {
  readonly [I in keyof Items]: Items[I] extends Type<infer T> ? T : never;
};

/** The fields stored in topics, with what a filter takes for each. Shown as the object it is, as a struct is. */
export type IndexedOf<F> = {
  readonly [K in keyof F as F[K] extends Indexed<any> ? K : never]: F[K] extends Type<infer T>
    ? T
    : never;
} & {};
