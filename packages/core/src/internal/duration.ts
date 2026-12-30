import { Duration, Option } from "effect";

/**
 * How long something lasts, as a program or its configuration says it: none when that is no
 * duration. `Duration` reads a number that is none as no time at all, and a limit of no time ends
 * whatever it is for.
 */
export const asDuration = (given: Duration.Input): Option.Option<Duration.Duration> =>
  Number.isNaN(given) ? Option.none() : Duration.fromInput(given);
