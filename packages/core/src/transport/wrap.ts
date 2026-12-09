/**
 * A transport around another one: `Transport.wrap`. It is made as a merged transport is, of
 * one transport, with a state of its own. It asks nothing by itself: whoever holds it, the
 * layer of the chain or a merged transport, checks the chain of the node through it.
 *
 * ```text
 * built            the transport it wraps, then `state`, once: in the scope of the layer
 * a request        `request`, which sends it on with `next`, changed or not, or answers it
 * a subscription   `subscribe`, around the stream of the times the node takes it
 * eth_subscribe,   through `request`, where the subscriptions are the library's
 * eth_unsubscribe
 * ```
 */
import { Context, Effect, type Scope, Stream } from "effect";
import type * as Chain from "../chain/Chain.ts";
import { publicly } from "./chains.ts";
import { type Connected, isConnected, nameOf } from "./connector.ts";
import * as Liveness from "./liveness.ts";
import { assembled } from "./merged.ts";
import type { Error, Opened, Subscriptions } from "./service.ts";
import { remade, remaking, type Through } from "./through.ts";
import type { Needs, Provides, Request, Self, Wrap } from "./Transport.ts";

// Declared in the file of their module, `Transport`.
export type { Self, Wrap } from "./Transport.ts";

/**
 * Which transport a wrap is on, for its `state` to read: `yield* Transport.Where`. It is there
 * while `state` runs, and nowhere else: `request` and `subscribe` are told the same as their
 * third argument.
 */
export class Where extends Context.Service<
  Where,
  {
    /** The chain the transport is for. */
    readonly chain: Chain.Chain;
    /**
     * Where the transport goes, and never its URL: the host of the URL, `<redacted>` for a
     * secret one, `ipc`, `eip1193`, `custom` for a layer of your own, and
     * `fallback(a.example, b.example)` for a merged one.
     */
    readonly transport: string;
  }
>()("@ethect/core/Transport/Where") {}

/**
 * A wrap: a function of a chain that gives the chain with its transport wrapped. It pipes
 * after a transport, `base.pipe(Transport.http(url), logged)`, and wraps the public URL of a
 * chain that was given none, `mainnet.pipe(logged)`.
 *
 * ```ts
 * // At most 8 requests at a time to each node.
 * const limited = Transport.wrap({
 *   state: Semaphore.make(8),
 *   request: (request, next, { state: permits }) => permits.withPermits(1)(next(request)),
 * });
 * ```
 *
 * `state` is made once for each transport, when its layer is built: once for each chain, and
 * once for each member of a `Transport.fallback`. It runs in the scope of the layer, so what
 * it forks ends with the layer, and it can read {@link Where}. Without `state`, the state is
 * `undefined`.
 *
 * `request` is given each request, `next` to send it on, and `{ chain, transport, state }`.
 * It cannot add a failure. `subscribe` is given the params of a subscription and gives back
 * the stream of the times the node takes it, each with its `items`. On a transport that does
 * not push it is never called.
 *
 * What `state`, `request` and `subscribe` need is needed by the layer of the chain. A wrap is
 * applied before that layer is built: what the chain sets (its Multicall3, its block time)
 * still applies.
 */
export const wrap =
  <S = undefined, R = never, RState = never>(wrapping: {
    readonly state?: Effect.Effect<S, never, RState | Scope.Scope | Where>;
    readonly request?: (
      request: Request,
      next: (request: Request) => Effect.Effect<unknown, Error>,
      self: Self<S>,
    ) => Effect.Effect<unknown, Error, R>;
    readonly subscribe?: (
      params: ReadonlyArray<unknown>,
      next: (params: ReadonlyArray<unknown>) => Stream.Stream<Opened, Error>,
      self: Self<S>,
    ) => Stream.Stream<Opened, Error, R>;
  }): Wrap<R | Exclude<RState, Scope.Scope | Where>> =>
  <C extends Chain.Chain>(chain: C) => {
    const wrapped: Connected<any, any> = isConnected(chain) ? chain : publicly(chain);
    // It is the same transport to whoever names it: a member of a fallback, another wrap.
    const transport = nameOf(wrapped);
    return assembled(chain, [wrapped], transport, ([inner], [pusher]) =>
      Effect.gen(function* () {
        const where = { chain, transport };
        const state =
          wrapping.state === undefined
            ? (undefined as S)
            : yield* Effect.provideService(wrapping.state, Where, where);
        const self: Self<S> = { ...where, state };
        // What `request` and `subscribe` need is taken here, where the transport is built.
        // Whoever sends a request keeps what is theirs: their span, their logger, their clock.
        const needs = yield* Effect.context<R>();
        const within = (outside: Context.Context<never>) => Context.merge(needs, outside);
        const { request, subscribe } = wrapping;

        /** `request` around a way to send a request. */
        const around = (next: (request: Request) => Effect.Effect<unknown, Error>) =>
          request === undefined
            ? next
            : (sent: Request) => Effect.updateContext(request(sent, next, self), within);

        /** The same, around the calls of subscriptions. */
        const through: Through = (inner) => {
          const send = around(({ method, params }) => inner(method, params));
          return (method, params) => send({ method, params });
        };

        /** `subscribe` around subscriptions whose calls already go through `request`. */
        const pushing = (subscriptions: Subscriptions["Service"]): Subscriptions["Service"] => {
          if (subscribe === undefined) return subscriptions;
          const opened = (params: ReadonlyArray<unknown>) =>
            Stream.updateContext(subscribe(params, subscriptions.opened, self), within);
          return Liveness.mark(
            remaking(
              {
                opened,
                // The items of each time the node took the subscription, one after the other.
                subscribe: (params) => opened(params).pipe(Stream.switchMap(({ items }) => items)),
              },
              (outer) => pushing(remade(subscriptions, outer)),
            ),
            // the connection is the same one: what is known of it is known of this too
            Liveness.of(subscriptions),
          );
        };

        return {
          // The wrap asks nothing of its own: the layer of the chain, or the merged transport it
          // is a member of, checks the chain of the node through it.
          request: around(({ method, params }) => inner!.request(method, params)),
          subscriptions:
            pusher === undefined
              ? undefined
              : pushing(request === undefined ? pusher : remade(pusher, through)),
        };
      }),
    ) as unknown as Connected<Needs<C> | R | Exclude<RState, Scope.Scope | Where>, Provides<C>>;
  };
