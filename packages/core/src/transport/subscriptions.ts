import { type Cause, Effect, Fiber, Latch, PubSub, Queue, type Scope, Stream } from "effect";
import { isGone } from "./failures.ts";
import * as JsonRpc from "./jsonRpc.ts";
import type { Error, Opened, Subscriptions } from "./service.ts";
import { remaking } from "./through.ts";
import type { PushConnection as Connection, PushedItem } from "./Transport.ts";

// Declared in the file of their module, `Transport`.
export type { PushConnection as Connection, PushedItem as Item } from "./Transport.ts";

/** How many items of a subscription wait for who reads them. */
const MOST = 10_000;

/** What comes since somebody listens. */
interface Incoming {
  /** The items of a subscription, once the node gave its id. */
  readonly of: (id: string) => Stream.Stream<unknown>;
  /** Done when the reader was too far behind, and is done with all that waited. */
  readonly behind: Effect.Effect<void>;
}

/** A connection whose items are listened to in another way than a `PubSub`. */
export interface Listened extends Omit<Connection, "items"> {
  /** Listens from when it runs until its scope closes. */
  readonly listen: Effect.Effect<Incoming, never, Scope.Scope>;
}

/** One who listens. */
interface Listener {
  readonly queue: Queue.Queue<PushedItem, Cause.Done>;
  /** The subscription they listen to, once the node gave its id. */
  id?: string;
}

const itemsOf = (items: Stream.Stream<PushedItem>, id: string): Stream.Stream<unknown> =>
  items.pipe(
    Stream.filter((item) => item.subscription === id),
    Stream.map((item) => item.result),
  );

/**
 * The listeners of a connection, each with a queue of its own: a page that only sends would ship a
 * `PubSub` for this alone. A queue takes {@link MOST} items, or a node could fill the memory. The
 * next one ends it: its reader is given what waits, and is told that something is left out.
 */
export const listeners = (): {
  /** Gives an item to who listens to its subscription. */
  readonly push: (item: PushedItem) => void;
  readonly listen: Listened["listen"];
} => {
  const all = new Set<Listener>();
  return {
    push: (item) => {
      for (const listener of all) {
        if (listener.id !== undefined && listener.id !== item.subscription) continue;
        if (Queue.offerUnsafe(listener.queue, item)) continue;
        all.delete(listener);
        Queue.endUnsafe(listener.queue);
      }
    },
    listen: Effect.acquireRelease(
      Effect.map(Queue.dropping<PushedItem, Cause.Done>(MOST), (queue): Listener => {
        const listener = { queue };
        all.add(listener);
        return listener;
      }),
      (listener) =>
        Effect.suspend(() => {
          all.delete(listener);
          // what nobody read goes with the subscription
          return Effect.andThen(Queue.clear(listener.queue), Queue.end(listener.queue));
        }),
    ).pipe(
      Effect.map((listener) => {
        const behind = Latch.makeUnsafe(false);
        return {
          of: (id) => {
            listener.id = id;
            // A reader takes all that waits at once: the queue is empty before they are done with it.
            return Stream.concat(
              itemsOf(Stream.fromQueue(listener.queue), id),
              Stream.fromEffectDrain(behind.open),
            );
          },
          behind: behind.await,
        };
      }),
    ),
  };
};

/**
 * Implements {@link Subscriptions} over a connection: what a transport of your
 * own needs to serve `eth_subscribe`, given a way to send calls and the items
 * the node pushes.
 *
 * A subscription lives on one connection, under an id the node assigns. When a
 * new connection replaces it, the subscription is issued again and the stream
 * carries on; what the node emitted in between is not replayed. `opened` says
 * when the node took it, to whoever has to read what was missed.
 *
 * What waits for a slow reader waits in your `PubSub`, as many as it takes.
 */
export const make = ({ items, ...connection }: Connection): Subscriptions["Service"] =>
  over({
    ...connection,
    listen: Effect.map(PubSub.subscribe(items), (subscription) => ({
      of: (id) => itemsOf(Stream.fromSubscription(subscription), id),
      behind: Effect.never,
    })),
  });

/** The same as {@link make}, for a transport that knows its {@link listeners}: it ships no `PubSub`. */
export const over = (connection: Listened): Subscriptions["Service"] => {
  const { request, listen, scope } = connection;
  const connections = connection.connections ?? Stream.make(0);
  const isLive = connection.isLive ?? (() => true);
  // Only a connection that is replaced has a next one to wait for.
  const replaced = connection.connections !== undefined;

  /**
   * One `eth_subscribe` on a connection: it is done when the node answered, with the id it
   * gave and the items it pushes under it. The subscription is cancelled with its scope.
   *
   * It is said once, and held until the next connection, until nobody listens, or until its reader
   * was too far behind: they are given another one, as after a connection.
   */
  const openOn = Effect.fnUntraced(function* (
    live: number,
    params: ReadonlyArray<unknown>,
  ): Effect.fn.Return<Stream.Stream<Opened, Error>, Error, Scope.Scope> {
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
    const behind = Effect.andThen(
      incoming.behind,
      Effect.logWarning(
        `The reader of a subscription to ${String(params[0])} was more than ${MOST} items behind. What came after them is missed, and the subscription is taken again`,
      ),
    );
    return Stream.concat(
      Stream.succeed({ id, items: incoming.of(id) }),
      Stream.fromEffectDrain(behind),
    );
  });

  const opened = (params: ReadonlyArray<unknown>): Stream.Stream<Opened, Error> =>
    connections.pipe(
      Stream.switchMap((live) => {
        const taken = openOn(live, params);
        return Stream.forever(
          Stream.unwrap(
            replaced
              ? // The connection went before the node answered: the next one takes over.
                Effect.catchIf(taken, isGone, () => Effect.succeed(Stream.never))
              : taken,
          ),
        );
      }),
    );

  // Over the same connection, with `eth_subscribe` and `eth_unsubscribe` sent another way.
  return remaking({ opened }, (through) => over({ ...connection, request: through(request) }));
};
