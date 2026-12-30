import { Effect, Predicate } from "effect";

/** The reason of the failure of a request, for the suites whose failures are of several types. */
export const reasonOf = (error: unknown): unknown =>
  Predicate.hasProperty(error, "reason") ? error.reason : error;

/** The tag of why an effect fails: of its reason, or of the failure when it has none. */
export const failsWith = <
  A,
  E extends { readonly _tag: string; readonly reason?: { readonly _tag: string } },
  R,
>(
  effect: Effect.Effect<A, E, R>,
) => Effect.map(Effect.flip(effect), (error) => error.reason?._tag ?? error._tag);
