/**
 * Bytes, as the signing primitives build them: joined, read from hex, and
 * written from the integers a transaction holds.
 */
import * as Hex from "../primitives/Hex.ts";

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

/** The bytes of hex digits that are known to be digits, two to a byte. */
export const fromDigits = (digits: string): Uint8Array =>
  Uint8Array.from({ length: digits.length / 2 }, (_, index) =>
    parseInt(digits.slice(index * 2, index * 2 + 2), 16),
  );

/** The bytes of a hex string of exactly `size` bytes, or `undefined` when it is anything else. */
export const sized = (hex: unknown, size: number): Uint8Array | undefined =>
  Hex.isHex(hex) && hex.length === 2 + size * 2 ? fromDigits(hex.slice(2)) : undefined;

/**
 * A non-negative integer as big-endian bytes with no leading zero, which makes
 * zero no byte at all: how RLP writes a number.
 */
export const fromUint = (value: bigint): Uint8Array => {
  const bytes: Array<number> = [];
  for (let rest = value; rest > 0n; rest >>= 8n) bytes.unshift(Number(rest & 0xffn));
  return Uint8Array.from(bytes);
};
