/** What waits for the owners of a Safe, for days: the pauses it makes, and when it ends. */
import { Schedule } from "effect";
import type * as Safe from "./Safe.ts";

/** The pauses between two questions while a service fails: 0.5 s, then twice as long, up to a minute. */
export const growing = Schedule.min([
  Schedule.exponential("500 millis"),
  Schedule.spaced("1 minute"),
]);

/** Whether nothing can happen to a transaction any more. */
export const isOver = ({ _tag }: Safe.Status | Safe.Missing): boolean =>
  _tag === "Executed" || _tag === "Failed" || _tag === "Replaced";
