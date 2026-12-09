/**
 * A transport around another one, for what it pushes: `Transport.wrapSubscriptions`. The
 * requests have a wrap of their own, `Transport.wrap`.
 *
 * ```text
 * built              the transport it wraps, then `init`, once, when that transport can push
 * a subscription     `subscribe`, around the stream of the times the node takes it
 * a transport that   is left as it is: `init` does not run, and `subscribe` is never called
 * does not push
 * ```
 */
import { Effect, type Scope, Stream } from "effect";
import type * as Chain from "../chain/Chain.ts";
import { around, started } from "./around.ts";
import type { Connected } from "./connector.ts";
import * as Liveness from "./liveness.ts";
import type { Error, Opened, Subscriptions } from "./service.ts";
import { remade, remaking } from "./through.ts";
import type { Needs, Provides, Request, Self, Wrap } from "./Transport.ts";

/**
 * A wrap around the subscriptions of a transport. It pipes as `Transport.wrap` does: after a
 * transport, `base.pipe(Transport.webSocket(url), counted)`, or around several as one.
 *
 * ```ts
 * // Logs each time a node takes a subscription.
 * const watched = Transport.wrapSubscriptions({
 *   subscribe: (params, next, { chain }) =>
 *     next(params).pipe(
 *       Stream.tap((opened) => Effect.log(`${chain.name} ${String(params[0])} ${opened.id}`)),
 *     ),
 * });
 * ```
 *
 * `subscribe` is given the params of a subscription, `next` to open it, and
 * `{ chain, transport, model }`. It gives back the stream of the times the node takes the
 * subscription, each with its `items`: both `subscribe` and `opened` of the transport are made
 * of it.
 *
 * `init` makes the model, as the one of `Transport.wrap` does: once for each transport, in the
 * scope of its layer. On a transport that does not push nothing runs: neither `init` nor
 * `subscribe`, and its layer still has no `Subscriptions`.
 *
 * What `init` and `subscribe` need is needed by the layer of the chain.
 */
export const wrapSubscriptions =
  <Model = undefined, R = never, RInit = never>(wrapping: {
    readonly init?: (where: {
      /** The chain the transport is for. */
      readonly chain: Chain.Any;
      /** Where the transport goes, and never its URL: see `Transport.Self`. */
      readonly transport: string;
    }) => Effect.Effect<Model, never, RInit | Scope.Scope>;
    readonly subscribe: (
      params: ReadonlyArray<unknown>,
      next: (params: ReadonlyArray<unknown>) => Stream.Stream<Opened, Error>,
      self: Self<Model>,
    ) => Stream.Stream<Opened, Error, R>;
  }): Wrap<R | Exclude<RInit, Scope.Scope>> =>
  <C extends Chain.Chain | Connected<any, any>>(chain: C) =>
    around(chain, (inner, pusher, where) => {
      const request = ({ method, params }: Request) => inner.request(method, params);
      // A transport that does not push has nothing to wrap: it is left as it is.
      if (pusher === undefined) return Effect.succeed({ request, subscriptions: undefined });
      return Effect.map(started<Model, R, RInit>(wrapping.init, where), ({ self, within }) => {
        /** `subscribe` around subscriptions. */
        const pushing = (subscriptions: Subscriptions["Service"]): Subscriptions["Service"] => {
          const opened = (params: ReadonlyArray<unknown>) =>
            Stream.updateContext(wrapping.subscribe(params, subscriptions.opened, self), within);
          return Liveness.mark(
            remaking(
              {
                opened,
                // The items of each time the node took the subscription, one after the other.
                subscribe: (params) => opened(params).pipe(Stream.switchMap(({ items }) => items)),
              },
              // A wrap of requests put around this one: their calls go through it, below this.
              (through) => pushing(remade(subscriptions, through)),
            ),
            // the connection is the same one: what is known of it is known of this too
            Liveness.of(subscriptions),
          );
        };
        return { request, subscriptions: pushing(pusher) };
      });
    }) as unknown as Connected<Needs<C> | R | Exclude<RInit, Scope.Scope>, Provides<C>>;
