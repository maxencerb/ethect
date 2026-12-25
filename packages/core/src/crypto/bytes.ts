/**
 * Bytes, as the signing primitives build them: joined, read from hex, and
 * written from the integers a transaction holds.
 */
import { Predicate, Result } from "effect";
import { typed } from "../internal/quoted.ts";
import * as Hex from "../primitives/Hex.ts";

/** No byte at all. */
const empty = Uint8Array.of();

/** Joins byte arrays into one. */
export const concat = (parts: ReadonlyArray<Uint8Array>): Uint8Array => {
  const joined = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    joined.set(part, offset);
    offset += part.length;
  }
  return joined;
};

/** The value of each hex digit, by its character code: a table read is cheaper than a parse. */
const DIGITS = (() => {
  const values = new Uint8Array(128);
  for (let digit = 0; digit < 10; digit++) values[48 + digit] = digit;
  for (let letter = 0; letter < 6; letter++)
    values[65 + letter] = values[97 + letter] = 10 + letter;
  return values;
})();

/**
 * The bytes of hex digits that are known to be digits, two to a byte, from
 * the one at `start`: `fromDigits(hex, 2)` reads past the `0x` without
 * copying the rest.
 */
export const fromDigits = (digits: string, start = 0): Uint8Array => {
  const bytes = new Uint8Array((digits.length - start) >> 1);
  for (let index = 0, at = start; index < bytes.length; index++, at += 2) {
    bytes[index] = (DIGITS[digits.charCodeAt(at)]! << 4) | DIGITS[digits.charCodeAt(at + 1)]!;
  }
  return bytes;
};

/** The bytes of a hex string of exactly `size` bytes, or `undefined` when it is anything else. */
export const sized = (hex: unknown, size: number): Uint8Array | undefined =>
  Hex.isHex(hex) && hex.length === 2 + size * 2 ? fromDigits(hex, 2) : undefined;

/**
 * The bytes of hex with two digits for each of them. Half a byte would be read as if a zero stood
 * before it, and what is signed or hashed would not be what was given.
 */
export const wholeResult = (hex: Hex.Hex): Result.Result<Uint8Array, Hex.InvalidHexError> => {
  const refused = (expected: string) =>
    Result.fail(
      new Hex.InvalidHexError({
        value: hex,
        message: `Expected ${expected}, got ${typed(hex)}`,
      }),
    );
  // what came as JSON may be no text at all
  if (!Predicate.isString(hex)) return refused("a 0x-prefixed hex string");
  return Result.flatMap(Hex.toBytesResult(hex), (bytes) =>
    hex.length % 2 === 0 ? Result.succeed(bytes) : refused("two hex digits for each byte"),
  );
};

/** {@link wholeResult}, or `undefined` for what it refuses. */
export const whole = (hex: Hex.Hex): Uint8Array | undefined =>
  Result.getOrUndefined(wholeResult(hex));

/**
 * A non-negative integer as big-endian bytes with no leading zero, which makes
 * zero no byte at all: how RLP writes a number.
 */
export const fromUint = (value: bigint): Uint8Array => {
  if (value <= 0n) return empty;
  // the engine writes the digits at once, where shifting a bigint makes one per byte
  const digits = value.toString(16);
  return fromDigits(digits.length % 2 === 0 ? digits : `0${digits}`);
};

/** The non-negative integer big-endian bytes hold: no byte at all is zero. */
export const toUint = (bytes: Uint8Array): bigint =>
  bytes.length === 0 ? 0n : BigInt(Hex.fromBytes(bytes));
