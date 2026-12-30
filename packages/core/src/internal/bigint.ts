/**
 * An amount under a limit that may not be given: the smaller of the two. `BigInt.min` of Effect is
 * for two amounts that are there.
 */
export const smaller = (amount: bigint, limit: bigint | undefined): bigint =>
  limit === undefined || amount < limit ? amount : limit;
