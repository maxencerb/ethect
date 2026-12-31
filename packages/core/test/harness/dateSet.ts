/** The date of the machine, set by its user or a time server while a program runs. */
import { Clock, Effect } from "effect";

const HOUR = 3_600_000;

/** Both ways a date is set, for a test of each. */
export const ways = [
  ["an hour ahead", HOUR],
  ["an hour back", -HOUR],
] as const;

/** A clock whose date is moved, by as much as is said at each look. The time that goes by, and the pauses, stay right. */
const movedBy = (clock: Clock.Clock, millis: () => number): Clock.Clock => {
  const date = () => clock.currentTimeMillisUnsafe() + millis();
  const nanos = () => clock.currentTimeNanosUnsafe() + BigInt(millis()) * 1_000_000n;
  return Object.create(clock, {
    currentTimeMillisUnsafe: { value: date },
    currentTimeMillis: { value: Effect.sync(date) },
    currentTimeNanosUnsafe: { value: nanos },
    currentTimeNanos: { value: Effect.sync(nanos) },
  });
};

/** Runs an effect on a machine whose date somebody moved. A function says by how much at each look. */
export const dated =
  (millis: number | (() => number)) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Clock.clockWith((clock) => {
      const by = typeof millis === "number" ? () => millis : millis;
      return Effect.provideService(effect, Clock.Clock, movedBy(clock, by));
    });

/** The same for the clock of a test, moved while it runs. */
export const dateSet = Effect.map(Clock.Clock, (clock) => {
  let skew = 0;
  return {
    /** Moves the date by this many milliseconds from what it is without this. */
    by: (millis: number) =>
      Effect.sync(() => {
        skew = millis;
      }),
    provide: Effect.provideService(
      Clock.Clock,
      movedBy(clock, () => skew),
    ),
  };
});
