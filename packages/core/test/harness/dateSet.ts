/** The date of the machine, set by its user or a time server while a program runs. */
import { Clock, Effect } from "effect";

const HOUR = 3_600_000;

/** Both ways a date is set, for a test of each. */
export const ways = [
  ["an hour ahead", HOUR],
  ["an hour back", -HOUR],
] as const;

/** The clock of the test, whose date alone moves. The time that goes by, and the pauses, stay right. */
export const dateSet = Effect.map(Clock.Clock, (clock) => {
  let skew = 0;
  const date = () => clock.currentTimeMillisUnsafe() + skew;
  const nanos = () => BigInt(date()) * 1_000_000n;
  const moved: Clock.Clock = Object.create(clock, {
    currentTimeMillisUnsafe: { value: date },
    currentTimeMillis: { value: Effect.sync(date) },
    currentTimeNanosUnsafe: { value: nanos },
    currentTimeNanos: { value: Effect.sync(nanos) },
  });
  return {
    /** Moves the date by this many milliseconds from what it is without this. */
    by: (millis: number) =>
      Effect.sync(() => {
        skew = millis;
      }),
    provide: Effect.provideService(Clock.Clock, moved),
  };
});
