import { Deferred, Effect, type Scope } from "effect";
import type * as Chain from "../chain/Chain.ts";
import { TransportError } from "../errors/TransportError.ts";

/**
 * The failure of a request made after the layer of its transport was released: by a fiber that
 * outlives the program the layer was provided to. `what` is the transport, and `why` when.
 */
export const closed = (what: string, why: string): TransportError =>
  new TransportError({
    reason: { _tag: "Closed" },
    message: `${what} is closed: the layer it comes from was released ${why}`,
  });

/** The failure of a request over the transport of a chain, once it is closed. */
export const closedOf = (chain: Chain.Chain, why = "before this request"): TransportError =>
  closed(`The transport of ${chain.name}`, why);

/** Waits for the layer of the transport of a chain to be released, and fails with that. */
export const closing = (
  chain: Chain.Chain,
  why?: string,
): Effect.Effect<Effect.Effect<never, TransportError>, never, Scope.Scope> =>
  Effect.gen(function* () {
    const over = Deferred.makeUnsafe<never, TransportError>();
    yield* Effect.addFinalizer(() => Deferred.fail(over, closedOf(chain, why)));
    return Deferred.await(over);
  });
