import type { Indexed, Reference, Type } from "../abi/Type.ts";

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
  readonly [K in keyof F]: F[K] extends Type<infer T, any> ? T : never;
} & {};

/** The name of a field named `message` that is no text: the first that no other field has. */
type Free<F, Name extends string = "message_"> = Name extends keyof F ? Free<F, `${Name}_`> : Name;

/**
 * What an error of these fields holds. `message` is the error in words: a field of that name
 * is one when it is an `Abi.string`, and is `message_` otherwise, or the next name that is free.
 * A field named `_tag` is not kept: the tag is the error's name. Shown as the object it is.
 */
export type ErrorFieldsOf<F> = {
  readonly [
    K in keyof F as K extends "message"
      ? F[K] extends Reference<infer T, any>
        ? string extends T
          ? K
          : Free<F>
        : Free<F>
      : K extends "_tag"
        ? never
        : K
  ]: F[K] extends Type<infer T, any> ? T : never;
} & {};

/** What a tuple of these types is in TypeScript. */
export type Values<Items> = {
  readonly [I in keyof Items]: Items[I] extends Type<infer T, any> ? T : never;
};

/**
 * What values of these types fail with beside an `AbiError`: the errors of the types of your
 * own among them (`Abi.mapOrFail`). Given the fields of a struct or the items of a tuple:
 * `never` when none fails.
 */
export type ErrorOf<Types> =
  Types extends ReadonlyArray<infer Item> ? ErrorOfType<Item> : ErrorOfType<Types[keyof Types]>;

/** What one type fails with, for each of a union of types. */
type ErrorOfType<T> = T extends Type<any, infer E> ? E : never;

/**
 * The fields stored in topics, by name: their types, which a filter encodes the values it is
 * given with. Shown as the object it is, as a struct is.
 */
export type IndexedOf<F> = {
  readonly [K in keyof F as F[K] extends Indexed<any, any> ? K : never]: F[K];
} & {};
