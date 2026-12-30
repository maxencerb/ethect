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
import type { Error, Opened } from "./service.ts";
import { changed } from "./through.ts";
import type { Needs, Provides, Request, Self, Wrap } from "./Transport.ts";

/**
 * Wrap: around the subscriptions of a transport. It pipes as `Transport.wrap` does: after a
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
 * subscription, each with its `items`: what the `Subscriptions` of the transport give is made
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
      readonly chain: Chain.Chain;
      /** Where the transport goes, and never its URL: see `Transport.Self`. */
      readonly transport: string;
    }) => Effect.Effect<Model, never, RInit | Scope.Scope>;
    readonly subscribe: (
      params: ReadonlyArray<unknown>,
      next: (params: ReadonlyArray<unknown>) => Stream.Stream<Opened, Error>,
      self: Self<Model>,
    ) => Stream.Stream<Opened, Error, R>;
  }): Wrap<R | Exclude<RInit, Scope.Scope>> =>
  <C extends Connected<any, any>>(chain: C) =>
    around(chain, (inner, pusher, where) => {
      const request = ({ method, params }: Request) => inner.request(method, params);
      // A transport that does not push has nothing to wrap: it is left as it is.
      if (pusher === undefined) return Effect.succeed({ request, subscriptions: undefined });
      return Effect.map(started<Model, R, RInit>(wrapping.init, where), ({ self, within }) => ({
        request,
        subscriptions: changed(
          pusher,
          (opened) => (params) =>
            Stream.updateContext(wrapping.subscribe(params, opened, self), within),
        ),
      }));
    }) as unknown as Connected<Needs<C> | R | Exclude<RInit, Scope.Scope>, Provides<C>>;
