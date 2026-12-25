/**
 * The smaller of two amounts. Effect's `BigInt.min` takes either order of its arguments, and adds six
 * times the bytes of this one to a program.
 */

/** The smaller of two, of which the second may not be there. */
export const smaller = (a: bigint, b: bigint | undefined): bigint =>
  b === undefined || a < b ? a : b;
