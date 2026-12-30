/**
 * An integer as a 32-byte word, in 64 hex digits with no prefix, as a contract takes and returns
 * it: in two's complement when it is negative. A `number` is a count, which is never negative.
 */
export const word = (value: bigint | number): string =>
  (typeof value === "bigint" ? BigInt.asUintN(256, value) : value).toString(16).padStart(64, "0");

/**
 * The number that a node answered with, when its answer is one word: 64 digits. None otherwise, where
 * `BigInt` would read a number out of any other length.
 */
export const wordOf = (answer: string): bigint | undefined =>
  /^0x[\da-f]{64}$/i.test(answer) ? BigInt(answer) : undefined;
