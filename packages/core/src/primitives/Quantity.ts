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

// Not canonical, but nodes send them and they are harmless: leading zeros, and
// no digit at all for zero.
const digits = (hex: string) => (hex === "0x" ? "0x0" : hex);
const toHex = (value: bigint | number) => `0x${value.toString(16)}`;

/**
 * Reads the hex as `parse` turns its digits into a number. The hex is checked
 * here rather than by a check of its own: a node's answers hold thousands of
 * quantities, and each check is a step of the decoder. A failure reads as that
 * check's did, `Expected a hex quantity`.
 */
const quantity = <T extends bigint | number>(parse: (digits: string) => T) => {
  const read = (hex: string): T | undefined => (Hex.isHex(hex) ? parse(digits(hex)) : undefined);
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
