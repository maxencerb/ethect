/**
 * An integer as a 32-byte word, in 64 hex digits with no prefix, as a contract takes and returns
 * it: in two's complement when it is negative. A `number` is a count, which is never negative.
 */
export const word = (value: bigint | number): string =>
  (typeof value === "bigint" ? BigInt.asUintN(256, value) : value).toString(16).padStart(64, "0");
