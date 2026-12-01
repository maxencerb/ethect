import { Effect, Fiber, PubSub, type Scope, Stream } from "effect";
import * as JsonRpc from "./jsonRpc.ts";
import type { Error, Opened, Subscriptions, Transport } from "./service.ts";

/** An item a node pushed, under the id of the subscription it is for. */
export interface Item {
  readonly subscription: string;
  readonly result: unknown;
}

/** What a connection that can push offers, from which `eth_subscribe` streams are built. */
export interface Connection {
  /** Sends a call over the connection: `eth_subscribe` and `eth_unsubscribe` go through it. */
  readonly request: Transport["Service"]["request"];
  /** Every item the connection receives, whatever its subscription. */
  readonly items: PubSub.PubSub<Item>;
  /** Where the calls that outlive a stream run: its late `eth_unsubscribe`. */
  readonly scope: Scope.Scope;
  /**
   * For a connection that is replaced when it drops: emits an identifier each
   * time one is established, and fails when none will be made again.
   * Subscriptions are issued again on each. Left out, there is one connection,
   * and losing it fails the subscriptions that were being opened.
   */
  readonly connections?: Stream.Stream<number, Error>;
  /** Whether the connection with this identifier is still the live one. Left out, it is. */
  readonly isLive?: (connection: number) => boolean;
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
export const make = (connection: Connection): Subscriptions["Service"] => {
  const { request, items, scope } = connection;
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
    const incoming = yield* PubSub.subscribe(items);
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
    const pushed = Stream.fromSubscription(incoming).pipe(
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
                Effect.catchReasons(taken, "TransportError", {
                  ConnectionLost: () => Effect.succeed(Stream.never),
                  Unreachable: () => Effect.succeed(Stream.never),
                })
              : taken,
          );
        }),
      );

  return {
    subscribe: onEach((opened) => opened.items),
    // One is said once, and held until the next connection or until nobody listens.
    opened: onEach((opened) => Stream.concat(Stream.succeed(opened), Stream.never)),
    connections,
  };
};
