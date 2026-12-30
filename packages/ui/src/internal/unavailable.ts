import { Cause, Effect, Result, Schema } from "effect";

/** What could not be read, and why: a node that is offline, a wallet that has no such method. */
export class Unavailable extends Schema.TaggedError<Unavailable>()("WalletUiUnavailable", {
  message: Schema.String,
}) {}

/** What it says, in one line. An error of others can throw as it is read: it says nothing then. */
const textOf = (cause: Cause.Cause<unknown>) =>
  Result.try(() => `${Cause.prettyErrors(cause)[0]?.message ?? ""}`).pipe(
    Result.getOrElse(() => ""),
  );

/**
 * Says so of all that goes wrong. A defect is said too, whatever it is: one in the transport of the app, or
 * in a wallet, would take the button off the page.
 */
export const orUnavailable = <A, E, R>(
  read: Effect.Effect<A, E, R>,
): Effect.Effect<A, Unavailable, R> =>
  Effect.catchCause(read, (cause) => Effect.fail(new Unavailable({ message: textOf(cause) })));
