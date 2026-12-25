/** What a server that runs each request apart does to one, as Cloudflare Workers do. */
import { Clock, Effect, type Fiber } from "effect";

/**
 * Starts what a request does, and cuts it: from then on it hears no answer, its timers never go off,
 * and nothing in it ends or is interrupted. `asks` never answers, which is for the caller to see to.
 */
export const cut = <A, E, R>(
  asks: Effect.Effect<A, E, R>,
): Effect.Effect<Fiber.Fiber<A, E>, never, R> =>
  Effect.flatMap(Clock.Clock, (clock) =>
    asks.pipe(
      Effect.provideService(
        Clock.Clock,
        Object.create(clock, { sleep: { value: () => Effect.never } }) as Clock.Clock,
      ),
      Effect.forkDetach({ startImmediately: true }),
    ),
  );
