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

/** What a struct of these fields is in TypeScript. */
export type TypeOf<F> = { readonly [K in keyof F]: F[K] extends Type<infer T> ? T : never };

/** What a tuple of these types is in TypeScript. */
export type Values<Items> = {
  readonly [I in keyof Items]: Items[I] extends Type<infer T> ? T : never;
};

/** The names of the fields stored in topics. */
export type IndexedKeys<F> = { [K in keyof F]: F[K] extends Indexed<any> ? K : never }[keyof F];

/**
 * What a type holds, without what constructs it. Every schema declares a
 * constructor of nothing (`new (_: never): {}`), which a class has to replace
 * with its own to be extended.
 */
export type Unconstructed<T> = Pick<T, keyof T>;
