import { Clock, Effect, Random } from "effect";

/**
 * The ids of what is sent: the milliseconds, then three digits drawn at random, 16 digits in all.
 * They only grow, since a reader puts updates and events in the order of their ids. They stay
 * below 2^53: a relay answers an id as a JSON number, and a longer one would come back rounded.
 */
export const make: Effect.Effect<Effect.Effect<number>> = Effect.sync(() => {
  let last = 0;
  return Effect.zipWith(
    Clock.currentTimeMillis,
    Random.nextIntBetween(0, 1000, { halfOpen: true }),
    (now, drawn) => (last = Math.max(last + 1, now * 1000 + drawn)),
  );
});
