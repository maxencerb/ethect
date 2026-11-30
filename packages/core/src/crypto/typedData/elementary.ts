/**
 * The types of Solidity that EIP-712 takes, and their values as it hashes
 * them: each one a 32-byte word, kept here as 64 hex digits.
 */
import { Predicate, Result } from "effect";
import * as Address from "../../primitives/Address.ts";
import * as Hash from "../../primitives/Hash.ts";
import * as Hex from "../../primitives/Hex.ts";
import * as Bytes from "../bytes.ts";

/** 32 bytes, as 64 hex digits. */
export type Word = string;

const INTEGER_REGEXP = /^(u?)int([1-9]\d*)$/;
const BYTES_REGEXP = /^bytes([1-9]\d*)$/;
// As JSON carries an integer a number cannot hold. No longer than 256 bits can be.
const DIGITS_REGEXP = /^(-?\d{1,78}|0x[0-9a-fA-F]{1,64})$/;

/** The hash of words that follow each other, as a word. */
export const hashed = (words: string): Word => Hash.keccak256(Bytes.fromDigits(words)).slice(2);

/** An integer as a word, in two's complement when it is negative. */
const word = (value: bigint): Word => BigInt.asUintN(256, value).toString(16).padStart(64, "0");

/** The least and the greatest value of an integer type: `uint8` to `uint256`, `int8` to `int256`. */
const range = (type: string): readonly [least: bigint, greatest: bigint] | undefined => {
  const [, unsigned, size] = INTEGER_REGEXP.exec(type) ?? [];
  const bits = Number(size);
  if (!(bits >= 8 && bits <= 256 && bits % 8 === 0)) return undefined;
  const half = 2n ** BigInt(bits - 1);
  return unsigned === "u" ? [0n, 2n * half - 1n] : [-half, half - 1n];
};

/** The size of a fixed bytes type: `bytes1` to `bytes32`. */
const size = (type: string): number | undefined => {
  const bytes = Number(BYTES_REGEXP.exec(type)?.[1]);
  return bytes >= 1 && bytes <= 32 ? bytes : undefined;
};

/** The integer a value stands for: a bigint, a safe number, or digits in a string. */
const toBigInt = (value: unknown): bigint | undefined => {
  if (Predicate.isBigInt(value)) return value;
  if (Predicate.isNumber(value)) return Number.isSafeInteger(value) ? BigInt(value) : undefined;
  return Predicate.isString(value) && DIGITS_REGEXP.test(value) ? BigInt(value) : undefined;
};

/** Whether `type` is a type of Solidity that typed data can have. */
export const isElementary = (type: string): boolean =>
  ["address", "bool", "bytes", "string"].includes(type) ||
  range(type) !== undefined ||
  size(type) !== undefined;

/**
 * The word of a value of an elementary type: the value itself when it fits in
 * one, the hash of its bytes for `bytes` and `string`. `undefined` when the
 * value is not one of that type.
 */
export const encode = (type: string, value: unknown): Word | undefined => {
  if (type === "address") {
    // asked of text only: `isAddress` writes what it refuses, and not every value can be written
    return Predicate.isString(value) && Address.isAddress(value) ? word(BigInt(value)) : undefined;
  }
  if (type === "bool") return Predicate.isBoolean(value) ? word(value ? 1n : 0n) : undefined;
  if (type === "string") {
    return Predicate.isString(value) ? Hash.keccak256Utf8(value).slice(2) : undefined;
  }
  if (type === "bytes") {
    const bytes = Hex.isHex(value) ? Result.getOrUndefined(Hex.toBytesResult(value)) : undefined;
    return bytes === undefined ? undefined : Hash.keccak256(bytes).slice(2);
  }
  const fixed = size(type);
  if (fixed !== undefined) {
    // fixed bytes are at the start of their word
    return Hex.isHex(value) && value.length === 2 + fixed * 2
      ? value.slice(2).toLowerCase().padEnd(64, "0")
      : undefined;
  }
  const bounds = range(type);
  const integer = toBigInt(value);
  if (bounds === undefined || integer === undefined) return undefined;
  return integer >= bounds[0] && integer <= bounds[1] ? word(integer) : undefined;
};
