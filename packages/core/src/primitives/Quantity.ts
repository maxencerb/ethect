/**
 * JSON-RPC quantities: non-negative integers sent as hex with no leading zeros
 * (`"0x0"`, `"0x1b4"`).
 *
 * Amounts that can outgrow a double (wei, gas, block numbers, timestamps) decode
 * to `bigint` through {@link schema}. Small counters and indexes (chain ids,
 * nonces, positions in a block) decode to `number` through {@link numberSchema}.
 */
import { Effect, Schema, type SchemaAST, SchemaIssue, SchemaTransformation } from "effect";
import * as Plain from "../internal/plain.ts";
import * as Hex from "./Hex.ts";

const toHex = (value: bigint | number) => `0x${value.toString(16)}`;

// What each character is worth as a hex digit, 16 for what is none. Built by a call, which the
// build marks pure: a program that reads no quantity drops it.
const DIGITS = (() => {
  const digits = new Uint8Array(128).fill(16);
  for (let digit = 0; digit < 16; digit++) {
    digits["0123456789abcdef".charCodeAt(digit)] = digit;
    digits["0123456789ABCDEF".charCodeAt(digit)] = digit;
  }
  return digits;
})();

// `0x` and 13 digits: what they read to is below 2^52, which a number holds exactly.
const SHORT = 15;

// Nothing of a chain is above a word, 64 digits. What is sixteen times that is read by nobody: written
// in decimal, a megabyte of digits takes a fifth of a second, and ten of them three seconds.
const LONGEST = 1024;

/**
 * What a short quantity is worth, read in one pass over its digits: a block
 * number, an index, a timestamp. -1 for a longer one, and for what is no hex.
 * A character past the table reads `undefined`, which is not below 16 either.
 * Not canonical, but nodes send them and they are harmless: leading zeros, and
 * no digit at all for zero.
 */
const short = (hex: string): number => {
  const length = hex.length;
  if (length > SHORT || hex.charCodeAt(0) !== 48 || hex.charCodeAt(1) !== 120) return -1;
  let value = 0;
  for (let index = 2; index < length; index++) {
    const digit = DIGITS[hex.charCodeAt(index)]!;
    if (!(digit < 16)) return -1;
    value = value * 16 + digit;
  }
  return value;
};

/**
 * Reads the hex as `parse` turns it into a number: what a short one is worth,
 * and the digits of a longer one. The hex is checked here rather than by a
 * check of its own: a node's answers hold thousands of quantities, and each
 * check is a step of the decoder. A failure reads as that check's did,
 * `Expected a hex quantity`.
 */
const quantity = <T extends bigint | number>(parse: (digits: string | number) => T) => {
  const read = (hex: string): T | undefined => {
    if (typeof hex !== "string") return undefined;
    const value = short(hex);
    if (value >= 0) return parse(value);
    return hex.length <= LONGEST && Hex.isHex(hex) ? parse(hex) : undefined;
  };
  return SchemaTransformation.transformEffect<T, string>({
    decode: Plain.reads((hex: string, options: SchemaAST.ParseOptions) => {
      const value = read(hex);
      return value === undefined
        ? Effect.fail(new SchemaIssue.InvalidValue({ expected: "a hex quantity" }, hex, options))
        : Effect.succeed(value);
    }, read),
    encode: (value) => Effect.succeed(toHex(value)),
  });
};

/** The type of {@link schema}, under a name: the types built on it stay short. */
export interface schema extends Schema.decodeTo<Schema.BigInt, Schema.String> {}

/** A quantity as a `bigint`. */
export const schema: schema = Schema.String.pipe(
  Schema.decodeTo(
    // what hex digits read to cannot be negative: the check is for what is encoded
    Schema.BigInt.check(
      Schema.isGreaterThanOrEqualToBigInt(
        0n,
        Plain.tested((value: bigint) => value >= 0n),
      ),
    ),
    quantity(BigInt),
  ),
);

/** The type of {@link numberSchema}, under a name. */
export interface numberSchema extends Schema.decodeTo<Schema.Number, Schema.String> {}

/** A quantity as a `number`, for values that always fit a safe integer. */
export const numberSchema: numberSchema = Schema.String.pipe(
  Schema.decodeTo(
    // the range first: past it, a number is still an integer, only not a safe one
    Schema.Number.check(
      Schema.isBetween(
        { minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
        Plain.tested((value: number) => value >= 0 && value <= Number.MAX_SAFE_INTEGER),
      ),
      Schema.isInt(Plain.tested(Number.isSafeInteger)),
    ),
    quantity(Number),
  ),
);
