/**
 * `0x`-prefixed hexadecimal strings, the wire format of every Ethereum JSON-RPC
 * byte value.
 */
import { Data, Effect, Predicate, Result, Schema, SchemaTransformation } from "effect";
import * as Encoding from "effect/encoding/Hex";

/**
 * A `0x`-prefixed hexadecimal string, of bytes or of a number. What this library
 * decodes or builds is lowercase, so two values read from a node compare with
 * `===`; a value written by hand keeps the case it was written in.
 */
export type Hex = `0x${string}`;

/** A string that is not valid hex, or not hex of the expected length. */
export class InvalidHexError extends Data.TaggedError("InvalidHexError")<{
  readonly value: string;
  readonly message: string;
}> {}

const HEX_REGEXP = /^0x[0-9a-fA-F]*$/;

/** Whether `u` is a `0x`-prefixed hexadecimal string. */
export const isHex = (u: unknown): u is Hex => Predicate.isString(u) && HEX_REGEXP.test(u);

/**
 * Schema for a hex string matching `pattern`, described as `expected` in
 * decoding errors. The pattern is written for lowercase digits and must only
 * match `0x`-prefixed strings. Decoding lowercases, then matches; encoding
 * takes either case and sends the value as it is.
 */
export const matching = (pattern: RegExp, expected: string) =>
  Schema.String.pipe(
    Schema.decodeTo(
      Schema.String.check(
        Schema.isPattern(new RegExp(pattern.source, "i"), {
          expected,
          // what the schema generates is lowercase, as what it decodes is
          arbitraryConstraint: { patterns: [{ source: pattern.source, flags: "" }] },
        }),
      ).pipe(
        // the pattern has already established what the type says
        Schema.refine((value): value is Hex => value.startsWith("0x")),
      ),
      SchemaTransformation.toLowerCase(),
    ),
  );

/** The type of a hex schema, under a name: the types built on it stay short. */
export interface schema extends Schema.decodeTo<Schema.refine<Hex, Schema.String>, Schema.String> {}

/**
 * Schema for any `0x`-prefixed hexadecimal string. An odd number of digits is
 * allowed: quantities are hex too.
 */
export const schema: schema = matching(/^0x[0-9a-f]*$/, "a 0x-prefixed hex string");

/** Schema for exactly `size` bytes of hex, such as a 32-byte hash or an 8-byte nonce. */
export const sized = (size: number): schema =>
  matching(new RegExp(`^0x[0-9a-f]{${size * 2}}$`), `${size} bytes of 0x-prefixed hex`);

/** Encodes bytes as a lowercase hex string. */
export const fromBytes = (bytes: Uint8Array): Hex => `0x${Encoding.encode(bytes)}`;

/** Encodes a string as UTF-8 and returns it as hex. */
export const fromUtf8 = (value: string): Hex => `0x${Encoding.encode(value)}`;

// An odd number of digits is read as a number is: with a zero in front.
const wholeBytes = (digits: string) => (digits.length % 2 === 0 ? digits : `0${digits}`);

/** Pure parser behind {@link toBytes}, for callers that compose `Result`s. */
export const toBytesResult = (hex: string): Result.Result<Uint8Array, InvalidHexError> => {
  const invalid = () =>
    new InvalidHexError({ value: hex, message: `Expected a 0x-prefixed hex string, got ${hex}` });
  return hex.startsWith("0x")
    ? Result.mapError(Encoding.decode(wholeBytes(hex.slice(2))), invalid)
    : Result.fail(invalid());
};

/**
 * Decodes a hex string into bytes. An odd number of digits is read with a zero
 * in front, as {@link size} counts it: `0x123` is the two bytes `01 23`.
 */
export const toBytes = (hex: string): Effect.Effect<Uint8Array, InvalidHexError> =>
  Effect.fromResult(toBytesResult(hex));

/** Number of bytes {@link toBytes} reads from a hex string. */
export const size = (hex: Hex): number => Math.ceil((hex.length - 2) / 2);

/** Joins hex strings into one, each in the case it came in. */
export const concat = (...values: ReadonlyArray<Hex>): Hex =>
  `0x${values.map((v) => v.slice(2)).join("")}` as Hex;
