import { DateTime } from "effect";

/** A moment, on the clock of the person: `Tue, Dec 29, 2026, 1:12 AM GMT+1`. */
export const moment = (at: DateTime.Utc) =>
  DateTime.formatLocal(at, {
    weekday: "short",
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });

const relative = new Intl.RelativeTimeFormat(undefined, { numeric: "always" });
const UNITS = [
  ["day", 86_400],
  ["hour", 3_600],
  ["minute", 60],
] as const;

/** How long until a moment, from the time of the chain: `in 5 days`. Never less than it is. */
export const away = (at: DateTime.Utc, now: bigint) => {
  const seconds = Math.max(DateTime.toEpochMillis(at) / 1000 - Number(now), 0);
  // Two of a unit at least: "in 2 days" is said of 25 hours by nobody.
  const [unit, size] = UNITS.find(([, size]) => seconds >= 2 * size) ?? UNITS[2];
  return relative.format(Math.ceil(seconds / size), unit);
};
