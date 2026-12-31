/**
 * What was sent for a call: each of its requests, whichever node had it. An answer may repeat the
 * token of its request, which a client can make for each one, and it is read once others have left.
 * So a call has a list of its own, which goes with it, and a failure that keeps the answer is
 * written without what these requests carried.
 */
import { Context, Effect } from "effect";
import type { Sent } from "../internal/client.ts";

/** Reference: the requests of the call that runs. It is said inside the library only. */
export const Tries: Context.Reference<Array<Sent> | undefined> = Context.Reference<
  Array<Sent> | undefined
>("@ethect/core/Transport/Tries", { defaultValue: () => undefined });

/** A call that has a list of its own, another one each time it runs. What reads the answer is in it. */
export const withTries = <A, E, R>(call: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
  Effect.updateContext(call, (context: Context.Context<R>) => Context.add(context, Tries, []));
