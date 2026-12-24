import { Clock, Effect } from "effect";

/** Now, in seconds since 1970: how the protocol counts. */
export const seconds: Effect.Effect<number> = Effect.map(Clock.currentTimeMillis, (now) =>
  Math.floor(now / 1000),
);
