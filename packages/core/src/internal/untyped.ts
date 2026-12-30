/**
 * Two schemas for the fields of an error that have no type of their own. An exported type
 * never names them: a class that uses one is declared with what it is made of.
 */
import { identity, Option, Schema, SchemaTransformation } from "effect";
import { textOf } from "./quoted.ts";

/** A quantity in hex, as a node writes one: `JSON.stringify` alone throws on a `bigint`. */
const hex = (value: bigint): string =>
  value < 0n ? `-0x${(-value).toString(16)}` : `0x${value.toString(16)}`;

// An `Error` lists none of its fields: `JSON.stringify` alone writes it as `{}`.
const replacer = (_key: string, value: unknown): unknown =>
  typeof value === "bigint"
    ? hex(value)
    : value instanceof globalThis.Error
      ? { name: value.name, message: value.message }
      : value;

/** A value as JSON. What JSON cannot hold at all is `null`, and a value that loops is its text. */
export const toJson = (value: unknown): Schema.Json => {
  try {
    const text = JSON.stringify(value, replacer);
    return text === undefined ? null : (JSON.parse(text) as Schema.Json);
  } catch {
    return textOf(value);
  }
};

/**
 * Any value, written as `JSON.stringify` writes it, with a `bigint` as hex and an `Error` as
 * `{ name, message }`. It reads back as the JSON that was written. For what a node or a wallet
 * sent, which the package does not read.
 */
export const AnyJson = Schema.Json.pipe(
  Schema.decodeTo(
    Schema.Unknown,
    SchemaTransformation.transform<unknown, Schema.Json>({ decode: identity, encode: toJson }),
  ),
);

/** {@link AnyJson} as a key that may be absent. A key set to `undefined` is not written. */
export const OptionalJson = Schema.optionalKey(Schema.Json).pipe(
  Schema.decodeTo(
    Schema.optionalKey(Schema.Unknown),
    SchemaTransformation.transformOptional<unknown, Schema.Json>({
      decode: identity,
      encode: Option.flatMap((value) =>
        value === undefined ? Option.none() : Option.some(toJson(value)),
      ),
    }),
  ),
);

/** A field that stays where it was made: it is never written, and it is absent once read. */
export const Local = Schema.optionalKey(Schema.Never).pipe(
  Schema.decodeTo(
    Schema.optionalKey(Schema.Unknown),
    SchemaTransformation.transformOptional<unknown, never>({
      decode: () => Option.none(),
      encode: () => Option.none(),
    }),
  ),
);
