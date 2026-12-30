/**
 * A transport around another one, for its requests: `Transport.wrap`. What a transport pushes
 * has a wrap of its own, `Transport.wrapSubscriptions`: a program that wraps requests ships
 * nothing of streams.
 *
 * ```text
 * built            the transport it wraps, then `init`, once: in the scope of the layer
 * a request        `request`, which sends it on with `next`, changed or not, or answers it
 * eth_subscribe,   through `request` too, where the subscriptions are the library's
 * eth_unsubscribe
 * ```
 */
import { Effect, type Scope } from "effect";
import type * as Chain from "../chain/Chain.ts";
import { around, started } from "./around.ts";
import type { Connected } from "./connector.ts";
import type { Error } from "./service.ts";
import { remade } from "./through.ts";
import type { Needs, Provides, Request, Self, Wrap } from "./Transport.ts";

// Declared in the file of their module, `Transport`.
export type { Self, Wrap } from "./Transport.ts";

/**
 * Wrap: a rule of your own around the requests of a transport: a limit of requests a second, a log of
 * which node answered, a cache. It pipes after a transport, `base.pipe(Transport.http(url), logged)`,
 * and gives the chain with its transport wrapped.
 *
 * ```ts
 * // Which node answered: `flow(Transport.http(url), logged)` is a member of a `Transport.fallback`.
 * const logged = Transport.wrap({
 *   request: (request, next, { transport }) =>
 *     next(request).pipe(Effect.tap(() => Effect.log(`${transport} answered ${request.method}`))),
 * });
 *
 * // At most 8 requests at a time to each node.
 * const limited = Transport.wrap({
 *   init: () => Semaphore.make(8),
 *   request: (request, next, { model: permits }) => permits.withPermits(1)(next(request)),
 * });
 *
 * // At most 10 requests a second to each node: one every 110 ms. `RateLimiter` is of
 * // `effect/persistence`. In memory it cannot fail.
 * const paced = Transport.wrap({
 *   init: () => RateLimiter.make.pipe(Effect.provide(RateLimiter.layerStoreMemory)),
 *   request: (request, next, { model: limiter }) =>
 *     RateLimiter.sleep(limiter, { key: "requests", limit: 1, window: "110 millis" }).pipe(
 *       Effect.orDie,
 *       Effect.andThen(next(request)),
 *     ),
 * });
 * ```
 *
 * `request` is given each request, `next` to send it on, and `{ chain, transport, model }`.
 * It cannot add a failure.
 *
 * `init` makes the model: it is told `{ chain, transport }`, and what it gives is the `model`
 * of `request`. It runs once for each transport, when its layer is built: once for each
 * chain, and once for each member of a `Transport.fallback`. It runs in the scope of the
 * layer, so what it forks ends with the layer. Without `init`, the model is `undefined`.
 *
 * What `init` and `request` need is needed by the layer of the chain. A wrap is applied before
 * that layer is built: what the chain sets (its Multicall3, its block time) still applies.
 */
export const wrap =
  <Model = undefined, R = never, RInit = never>(wrapping: {
    readonly init?: (where: {
      /** The chain the transport is for. */
      readonly chain: Chain.Chain;
      /** Where the transport goes, and never its URL: see `Transport.Self`. */
      readonly transport: string;
    }) => Effect.Effect<Model, never, RInit | Scope.Scope>;
    readonly request: (
      request: Request,
      next: (request: Request) => Effect.Effect<unknown, Error>,
      self: Self<Model>,
    ) => Effect.Effect<unknown, Error, R>;
  }): Wrap<R | Exclude<RInit, Scope.Scope>> =>
  <C extends Connected<any, any>>(chain: C) =>
    around(chain, (inner, pusher, where) =>
      Effect.map(started<Model, R, RInit>(wrapping.init, where), ({ self, within }) => {
        /** `request` around a way to send a request. */
        const sending =
          (next: (request: Request) => Effect.Effect<unknown, Error>) => (sent: Request) =>
            Effect.updateContext(wrapping.request(sent, next, self), within);
        return {
          // The wrap asks nothing of its own: the layer of the chain, or the merged transport it
          // is a member of, checks the chain of the node through it.
          request: sending(({ method, params }) => inner.request(method, params)),
          // What the transport pushes is left as it is, with its calls sent through `request`.
          subscriptions:
            pusher === undefined
              ? undefined
              : remade(pusher, (call) => {
                  const send = sending(({ method, params }) => call(method, params));
                  return (method, params) => send({ method, params });
                }),
        };
      }),
    ) as unknown as Connected<Needs<C> | R | Exclude<RInit, Scope.Scope>, Provides<C>>;
