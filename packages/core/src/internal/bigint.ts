/**
 * The smaller and the larger of two amounts. Effect's `BigInt.min` and `BigInt.max` take either
 * order of their arguments, and add six times the bytes of these to a program.
 */

/** The smaller of two, of which the second may not be there. */
export const smaller = (a: bigint, b: bigint | undefined): bigint =>
  b === undefined || a < b ? a : b;

/** The larger of two. */
export const larger = (a: bigint, b: bigint): bigint => (a > b ? a : b);
