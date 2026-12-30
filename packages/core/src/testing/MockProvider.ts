/**
 * An EIP-1193 provider answering from handlers written against the method
 * definitions: a wallet or node double for tests. Pass it to
 * `Eip1193.layer` to run any program against it.
 *
 * It runs no contract: a read is answered by {@link read}, and {@link node} takes a transaction
 * without running its call.
 */
import { Effect, Result } from "effect";
import * as Emitter from "../internal/emitter.ts";
import type * as Eip1193 from "../transport/Eip1193.ts";
import { type Handler, neverAsked } from "./mock/handlers.ts";
import { answered } from "./mock/reads.ts";

export { type Failure, type Handler, handler } from "./mock/handlers.ts";
export { node, type NodeOptions, type Outcome } from "./mock/node.ts";
export { read, type ReadOptions } from "./mock/reads.ts";

/** A mock provider: an EIP-1193 provider, plus what a test needs to drive and inspect it. */
export interface MockProvider extends Eip1193.Provider {
  /** Every call received, in order. */
  readonly requests: ReadonlyArray<{ readonly method: string; readonly params: unknown }>;
  /** Emits an event to its listeners, such as `accountsChanged` or `message`. */
  readonly emit: (event: string, payload: unknown) => void;
  /** How many listeners an event has. */
  readonly listenerCount: (event: string) => number;
}

/**
 * Makes a provider that answers with the first handler for the method called
 * that accepts the call's params, and rejects a method without a handler with
 * `4200 Unsupported method`. Params no handler of the method accepts are left
 * to its first one, which rejects them with `-32602 Invalid params`.
 *
 * The order is yours: put a handler before the one it replaces, and before those of {@link node}. One
 * that is never asked, since one before it answers all that it would, fails every request, which says so.
 *
 * Reads merged into one call to Multicall3 are answered one by one, unless a handler of `eth_call`
 * accepts the whole of it.
 */
export const make = (handlers: ReadonlyArray<Handler>): MockProvider => {
  const requests: Array<{ readonly method: string; readonly params: unknown }> = [];
  const answer = answered(handlers);
  const wrong = neverAsked(handlers);
  return {
    ...Emitter.make(),
    requests,
    request: ({ method, params = [] }) => {
      requests.push({ method, params });
      if (wrong !== undefined) return Promise.reject({ code: -32602, message: wrong });
      return Effect.runPromise(Effect.result(answer(method, params))).then((result) =>
        Result.isSuccess(result) ? result.success : Promise.reject(result.failure),
      );
    },
  };
};
