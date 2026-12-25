/** What waits for the owners of a Safe, for days: the pauses it makes, and when it ends. */
import { growing } from "../internal/growing.ts";
import type * as Safe from "./Safe.ts";

/**
 * The pauses between two questions while a service fails: 0.5 s, then twice as long, up to a
 * minute.
 */
export const pauses = growing("500 millis", "1 minute");

/**
 * The pause after a question while the owners take their time, in milliseconds: a thirtieth of how long
 * it has been, so that a wait of days does not ask as often as one of a minute.
 */
export const pause = (waited: number, least: number): number =>
  Math.min(Math.max(waited / 30, least), 15_000);

/** Whether nothing can happen to a transaction any more. */
export const isOver = ({ _tag }: Safe.Status | Safe.Missing): boolean =>
  _tag === "Executed" || _tag === "Failed" || _tag === "Replaced";
