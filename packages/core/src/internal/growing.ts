/** The pauses between two attempts: longer each time, up to a limit. */
import { type Duration, Schedule } from "effect";

/** `from`, then `factor` times as long at each step, twice when it is not said, up to `to`. */
export const growing = (from: Duration.Input, to: Duration.Input, factor?: number) =>
  Schedule.min([Schedule.exponential(from, factor), Schedule.spaced(to)]);
