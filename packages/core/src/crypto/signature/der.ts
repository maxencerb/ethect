/**
 * A signature in DER, as OpenSSL, a KMS and an HSM write it:
 *
 * ```text
 * 30, the size of the rest | 02, the size of r, r | 02, the size of s, s
 * ```
 *
 * `r` and `s` are signed integers with no byte too many: one whose first bit is set has a zero in
 * front, and one with zeros in front is shorter than 32 bytes. Each signature has one writing.
 */
import { Predicate, Result } from "effect";
import { word } from "../../internal/integer.ts";
import type * as Hex from "../../primitives/Hex.ts";
import * as Bytes from "../bytes.ts";
import type { SignatureError } from "../errors.ts";
import { fail, inRange, outOfRange } from "./hex.ts";

/** The integer written at `at`, and where it ends, or `undefined` when none is written there. */
const integerAt = (bytes: Uint8Array, at: number) => {
  const [tag, size = 0, first = 0, second = 0] = bytes.subarray(at, at + 4);
  const start = at + 2;
  const end = start + size;
  const isNegative = first >= 0x80;
  const isPadded = size > 1 && first === 0 && second < 0x80;
  return tag === 0x02 && size > 0 && end <= bytes.length && !isNegative && !isPadded
    ? { value: Bytes.toUint(bytes.subarray(start, end)), end }
    : undefined;
};

/** Two integers of 33 bytes at most: the size of what follows is always one byte. */
const LONGEST = 72;

/** Reads a signature in DER, and writes it as `r ‖ s`: 64 bytes, with no parity. */
export const fromDer = (der: Hex.Hex | Uint8Array): Result.Result<Hex.Hex, SignatureError> => {
  const bytes = Predicate.isUint8Array(der) ? der : (Bytes.whole(der) ?? Uint8Array.of());
  const { length } = bytes;
  const isList = length <= LONGEST && bytes[0] === 0x30 && bytes[1] === length - 2;
  const r = isList ? integerAt(bytes, 2) : undefined;
  const s = r === undefined ? undefined : integerAt(bytes, r.end);
  if (r === undefined || s === undefined || s.end !== length) {
    return fail("Expected a signature in DER: a list of two integers, r and s, and nothing else");
  }
  if (!inRange(r.value, s.value)) return outOfRange();
  const words: Hex.Hex = `0x${word(r.value)}${word(s.value)}`;
  return Result.succeed(words);
};
