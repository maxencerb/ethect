/**
 * Bytes, as the signing primitives build them: joined, read from hex, and
 * written from the integers a transaction holds.
 */
import { Result } from "effect";
import * as Encoding from "effect/encoding/Hex";
import { typed } from "../internal/quoted.ts";
import * as Hex from "../primitives/Hex.ts";

export { concat } from "effect/Bytes";

/** No byte at all: zero as RLP writes it, and the `to` of a deployment. */
export const empty = Uint8Array.of();

/**
 * The bytes of hex digits that are known to be digits, two to a byte, from the one at `start`:
 * `fromDigits(hex, 2)` reads past the `0x`. What is no digit after all makes no byte, and no throw.
 */
export const fromDigits = (digits: string, start = 0): Uint8Array =>
  Result.getOrElse(Encoding.decode(digits.slice(start)), () => empty);

/** The bytes of a hex string of exactly `size` bytes, or `undefined` when it is anything else. */
export const sized = (hex: unknown, size: number): Uint8Array | undefined =>
  Hex.isHex(hex) && hex.length === 2 + size * 2 ? fromDigits(hex, 2) : undefined;

/**
 * The bytes of hex with two digits for each of them. Half a byte would be read as if a zero stood
 * before it, and what is signed or hashed would not be what was given.
 */
export const wholeResult = (hex: Hex.Hex): Result.Result<Uint8Array, Hex.Error> =>
  Result.flatMap(Hex.toBytesResult(hex), (bytes) =>
    hex.length % 2 === 0
      ? Result.succeed(bytes)
      : Result.fail(
          new Hex.Error({
            reason: { _tag: "Length" },
            value: hex,
            message: `Expected two hex digits for each byte, got ${typed(hex)}`,
          }),
        ),
  );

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
