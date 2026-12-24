import { Effect } from "effect";

/** Something that went wrong where nobody waits for it: it is logged, and the program goes on. */
export const noted = <E extends { readonly message: string }, R>(
  work: Effect.Effect<void, E, R>,
): Effect.Effect<void, never, R> =>
  Effect.catch(work, (error) => Effect.logWarning(error.message, error));
