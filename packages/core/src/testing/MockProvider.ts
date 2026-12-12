/**
 * An EIP-1193 provider answering from handlers written against the method
 * definitions: a wallet or node double for tests. Pass it to
 * `Transport.eip1193` to run any program against it.
 */
import { Effect, Result, Schema } from "effect";
import type * as Eip1193 from "../transport/Eip1193.ts";
import type * as Method from "../rpc/Method.ts";
import type * as RpcError from "../errors/RpcError.ts";

/** The error object a handler fails with, as a wallet would reject with it. */
export type Failure = typeof RpcError.Wire.Type;

/** How the mock answers one method. */
export interface Handler {
  readonly method: string;
  readonly respond: (params: unknown) => Effect.Effect<unknown, unknown>;
  /** Whether these params are for this handler to answer. Left out, any are. */
  readonly accepts?: (params: unknown) => boolean;
}

/** A method, or one made of several variants with `Method.overload`. */
type Mockable =
  | Method.Any
  | { readonly method: string; readonly variants: ReadonlyArray<Method.Any> };

/** The definitions a handler answers for: the method itself, or each of its variants. */
type Variant<M extends Mockable> = M extends { readonly variants: ReadonlyArray<infer V> } ? V : M;

/**
 * Answers `method` with `respond`, which takes the call's arguments decoded
 * and returns its result, both as the method's schemas type them. For a method
 * with variants, `respond` answers them all: it gets the arguments of the
 * variant called and returns that variant's result.
 */
export const handler = <M extends Mockable>(
  method: M,
  respond: (
    ...args: Parameters<Variant<M>>
  ) => Effect.Effect<Variant<M>["result"]["Type"], Failure>,
): Handler => {
  const variants = ("variants" in method ? method.variants : [method as Method.Any]).map(
    (variant) => ({
      decode: Schema.decodeUnknownResult(variant.params as Schema.Codec<unknown, unknown>),
      encode: Schema.encodeEffect(variant.result as Schema.Codec<unknown, unknown>),
    }),
  );
  // The variant called is the first whose params read the request's. When
  // none does, the first one's refusal is the answer.
  const read = (params: unknown) => {
    const attempts = variants.map(({ decode, encode }) =>
      Result.map(decode(params), (args) => ({ args, encode })),
    );
    return attempts.find(Result.isSuccess) ?? attempts[0]!;
  };
  return {
    method: method.method,
    accepts: (params) => Result.isSuccess(read(params)),
    respond: (params) =>
      Effect.fromResult(read(params)).pipe(
        Effect.mapError((cause): Failure => ({ code: -32602, message: cause.message })),
        Effect.flatMap(({ args, encode }) =>
          respond(...((Array.isArray(args) ? args : [args]) as Parameters<Variant<M>>)).pipe(
            Effect.flatMap(encode),
          ),
        ),
      ),
  };
};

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
 */
export const make = (handlers: ReadonlyArray<Handler>): MockProvider => {
  const requests: Array<{ readonly method: string; readonly params: unknown }> = [];
  const listeners = new Map<string, Set<(payload: unknown) => void>>();
  return {
    requests,
    request: ({ method, params = [] }) => {
      requests.push({ method, params });
      const named = handlers.filter((handler) => handler.method === method);
      const handler = named.find((handler) => handler.accepts?.(params) ?? true) ?? named[0];
      const answer =
        handler === undefined
          ? Effect.fail<Failure>({ code: 4200, message: `Unsupported method ${method}` })
          : handler.respond(params);
      return Effect.runPromise(Effect.result(answer)).then((result) =>
        Result.isSuccess(result) ? result.success : Promise.reject(result.failure),
      );
    },
    on: (event, listener) => {
      listeners.set(event, (listeners.get(event) ?? new Set()).add(listener));
    },
    removeListener: (event, listener) => {
      listeners.get(event)?.delete(listener);
    },
    emit: (event, payload) => {
      for (const listener of listeners.get(event) ?? []) listener(payload);
    },
    listenerCount: (event) => listeners.get(event)?.size ?? 0,
  };
};
