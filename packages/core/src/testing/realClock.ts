/** The clock of the platform: a node counts on it, while the one of a test may stand still. */
import { Clock, Context, Effect } from "effect";

/** Runs an effect on the clock of the platform, whatever clock its program has. */
export const onRealClock: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R> =
  Effect.provideService(Clock.Clock, Context.get(Context.empty(), Clock.Clock));
