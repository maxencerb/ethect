/** The seconds of the contracts, as moments. */
import { DateTime } from "effect";

/** The last second a date can be of. A contract writes a later one, 2^64 - 1, for never. */
const LAST = 8_640_000_000_000n;

/** The moment of a Unix time in seconds. One past every date is the last date. */
export const at = (seconds: bigint): DateTime.Utc =>
  DateTime.makeUnsafe(Number(seconds < LAST ? seconds : LAST) * 1000);

/** Whether a contract says never. */
export const isNever = (seconds: bigint): boolean => seconds >= LAST;

export const latest = (first: bigint, ...others: ReadonlyArray<bigint>): bigint =>
  others.reduce((max, seconds) => (seconds > max ? seconds : max), first);
