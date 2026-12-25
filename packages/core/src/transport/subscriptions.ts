import { Effect, Fiber, PubSub, type Scope, Stream } from "effect";
import { isGone } from "./failures.ts";
import * as JsonRpc from "./jsonRpc.ts";
import type { Error, Opened, Subscriptions } from "./service.ts";
import { remaking } from "./through.ts";
import type { PushConnection as Connection, PushedItem } from "./Transport.ts";

// Declared in the file of their module, `Transport`.
export type { PushConnection as Connection, PushedItem as Item } from "./Transport.ts";

/** A connection whose items are listened to in another way than a `PubSub`. */
export interface Listened extends Omit<Connection, "items"> {
  /** Listens from when it runs until its scope closes: every item, whatever its subscription. */
  readonly listen: Effect.Effect<Stream.Stream<PushedItem>, never, Scope.Scope>;
}

/**
 * Implements {@link Subscriptions} over a connection: what a transport of your
 * own needs to serve `eth_subscribe`, given a way to send calls and the items
 * the node pushes.
 *
 * A subscription lives on one connection, under an id the node assigns. When a
 * new connection replaces it, the subscription is issued again and the stream
 * carries on; what the node emitted in between is not replayed. `opened` says
 * when the node took it, to whoever has to read what was missed.
 */
export const make = ({ items, ...connection }: Connection): Subscriptions["Service"] =>
  over({
    ...connection,
    listen: Effect.map(PubSub.subscribe(items), Stream.fromSubscription),
  });

/** The same as {@link make}, for a transport that knows its listeners: it ships no `PubSub`. */
export const over = (connection: Listened): Subscriptions["Service"] => {
  const { request, listen, scope } = connection;
  const connections = connection.connections ?? Stream.make(0);
  const isLive = connection.isLive ?? (() => true);
  // Only a connection that is replaced has a next one to wait for.
  const replaced = connection.connections !== undefined;

  /**
   * One `eth_subscribe` on a connection: it is done when the node answered, with the id it
   * gave and the items it pushes under it. The subscription is cancelled with its scope.
   */
  const openOn = Effect.fnUntraced(function* (
    live: number,
    params: ReadonlyArray<unknown>,
  ): Effect.fn.Return<Opened, Error, Scope.Scope> {
    // Listening starts before the request, so no item pushed right after
    // the node's answer is missed.
    const incoming = yield* listen;
    // The request runs outside the stream's scope: if the stream ends
    // before the node answers, the id still arrives and is unsubscribed.
    const subscribing = yield* request("eth_subscribe", params).pipe(
      Effect.flatMap(JsonRpc.subscriptionId),
      Effect.forkIn(scope),
    );
    yield* Effect.addFinalizer(() =>
      Fiber.join(subscribing).pipe(
        // An id is only meaningful on the connection that issued it.
        Effect.filterOrFail(() => isLive(live)),
        Effect.flatMap((id) => request("eth_unsubscribe", [id])),
        Effect.ignore,
        Effect.forkIn(scope),
      ),
    );
    const id = yield* Fiber.join(subscribing);
    const pushed = incoming.pipe(
      Stream.filter((item) => item.subscription === id),
      Stream.map((item) => item.result),
    );
    return { id, items: pushed };
  });

  /** What `use` makes of the subscription the node took, on each connection. */
  const onEach =
    <A>(use: (opened: Opened) => Stream.Stream<A, Error>) =>
    (params: ReadonlyArray<unknown>): Stream.Stream<A, Error> =>
      connections.pipe(
        Stream.switchMap((live) => {
          const taken = Effect.map(openOn(live, params), use);
          return Stream.unwrap(
            replaced
              ? // The connection went before the node answered: the next one takes over.
                Effect.catchIf(taken, isGone, () => Effect.succeed(Stream.never))
              : taken,
          );
        }),
      );

  return remaking(
    {
      subscribe: onEach((opened) => opened.items),
      // One is said once, and held until the next connection or until nobody listens.
      opened: onEach((opened) => Stream.concat(Stream.succeed(opened), Stream.never)),
    },
    // Over the same connection, with `eth_subscribe` and `eth_unsubscribe` sent another way.
    (through) => over({ ...connection, request: through(request) }),
  );
};
