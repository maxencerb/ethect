/**
 * JSON-RPC quantities: non-negative integers sent as hex with no leading zeros
 * (`"0x0"`, `"0x1b4"`).
 *
 * Amounts that can outgrow a double (wei, gas, block numbers, timestamps) decode
 * to `bigint` through {@link schema}. Small counters and indexes (chain ids,
 * nonces, positions in a block) decode to `number` through {@link numberSchema}.
 */
import { Effect, Schema, type SchemaAST, SchemaIssue, SchemaTransformation } from "effect";
import * as Hex from "./Hex.ts";

const toHex = (value: bigint | number) => `0x${value.toString(16)}`;

// Nothing of a chain is above a word, 64 digits. What is sixteen times that is read by nobody: written
// in decimal, a megabyte of digits takes a fifth of a second, and ten of them three seconds.
const LONGEST = 1024;

/**
 * Reads the hex as `parse` turns it into a number. The hex is checked here rather than by a check of
 * its own: a node's answers hold thousands of quantities, and each check is a step more for each.
 * Nodes send what is not canonical and does no harm: leading zeros, and no digit at all for zero.
 */
const quantity = <T extends bigint | number>(parse: (hex: string) => T) => {
  return SchemaTransformation.transformEffect<T, string>({
    decode: (hex: string, options: SchemaAST.ParseOptions) =>
      hex.length <= LONGEST && Hex.isHex(hex)
        ? Effect.succeed(parse(hex === "0x" ? "0x0" : hex))
        : Effect.fail(new SchemaIssue.InvalidValue({ expected: "a hex quantity" }, hex, options)),
    encode: (value) => Effect.succeed(toHex(value)),
  });
};

/** The type of {@link schema}, under a name: the types built on it stay short. */
export interface schema extends Schema.decodeTo<Schema.BigInt, Schema.String> {}

/** A quantity as a `bigint`. */
export const schema: schema = Schema.String.pipe(
  Schema.decodeTo(
    // what hex digits read to cannot be negative: the check is for what is encoded
    Schema.BigInt.check(Schema.isGreaterThanOrEqualToBigInt(0n)),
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
      Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }),
      Schema.isInt(),
    ),
    quantity(Number),
  ),
);
