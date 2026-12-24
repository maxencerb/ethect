import { Schedule } from "effect";

/** Between two attempts to be heard by a relay: longer and longer, and once a minute at least. */
export const pauses = Schedule.min([Schedule.exponential("1 second"), Schedule.spaced("1 minute")]);
