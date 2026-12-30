import { Cause, Effect, Fiber, identity, PubSub, Queue, type Scope, Stream } from "effect";
import { TransportError } from "../errors/TransportError.ts";
import { isGone } from "./failures.ts";
import * as JsonRpc from "./jsonRpc.ts";
import type { Error, Opened, Subscriptions } from "./service.ts";
import { remaking } from "./through.ts";
import type { PushConnection as Connection, PushedItem } from "./Transport.ts";

// Declared in the file of their module, `Transport`.
export type { PushConnection as Connection, PushedItem as Item } from "./Transport.ts";

/** What came since a listener is there. */
interface Incoming {
  /** The items of a subscription, once the node gave its id. */
  readonly of: (id: string) => Stream.Stream<unknown, Error>;
  /** Done when the listener was too far behind, and has read all that waited. */
  readonly left: Effect.Effect<void>;
}

/** A connection whose items are listened to in another way than a `PubSub`. */
export interface Listened extends Omit<Connection, "items"> {
  /** Listens from when it runs until its scope closes. */
  readonly listen: Effect.Effect<Incoming, never, Scope.Scope>;
}

const of = <E>(items: Stream.Stream<PushedItem, E>, id: string): Stream.Stream<unknown, E> =>
  items.pipe(
    Stream.filter((item) => item.subscription === id),
    Stream.map((item) => item.result),
  );

/** An item that waits, and how many characters the node wrote for it. */
interface Waiting {
  readonly item: PushedItem;
  readonly size: number;
}

/** One who listens. */
interface Listener {
  readonly queue: Queue.Queue<Waiting, Error | Cause.Done>;
  /** The subscription they listen to, once the node gave its id. */
  id: string | undefined;
  /** How many characters wait for them. */
  waiting: number;
}

/** The listeners of a connection. */
interface Listeners {
  /** Gives an item to who listens to its subscription. `size` is how much the node wrote for it. */
  readonly push: (item: PushedItem, size?: number) => void;
  readonly listen: Listened["listen"];
}

const behind = (most: number) =>
  new TransportError({
    reason: { _tag: "ConnectionLost" },
    message: `A subscription was ended: its reader is more than ${most} characters behind what the node pushes, and what came after is not there. Read faster, subscribe to less, or raise the maxAnswerBytes of the transport`,
  });

/**
 * Makes the listeners of a connection, each with a queue of its own: a page that only sends would
 * ship a `PubSub` for this alone. A reader who is more than `most` characters behind is given what
 * waits, then a failure. With no end to what waits, a node could fill the memory; and an item that is
 * left out is never left out in silence, since whoever reads events counts on all of them.
 */
export const listeners = (most = Infinity): Listeners => {
  const all = new Set<Listener>();
  return {
    push: (item, size = 0) => {
      for (const listener of all) {
        if (listener.id !== undefined && listener.id !== item.subscription) continue;
        listener.waiting += size;
        if (listener.waiting <= most) {
          Queue.offerUnsafe(listener.queue, { item, size });
        } else {
          all.delete(listener);
          Queue.failCauseUnsafe(listener.queue, Cause.fail(behind(most)));
        }
      }
    },
    listen: Effect.acquireRelease(
      Effect.map(Queue.unbounded<Waiting, Error | Cause.Done>(), (queue) => {
        const listener: Listener = { queue, id: undefined, waiting: 0 };
        all.add(listener);
        return listener;
      }),
      (listener) =>
        Effect.suspend(() => {
          all.delete(listener);
          // what nobody read goes with the subscription
          return Effect.andThen(
            Effect.ignore(Queue.clear(listener.queue)),
            Queue.end(listener.queue),
          );
        }),
    ).pipe(
      Effect.map((listener) => ({
        of: (id) => {
          listener.id = id;
          const taken = Stream.map(Stream.fromQueue(listener.queue), ({ item, size }) => {
            listener.waiting -= size;
            return item;
          });
          return of(taken, id);
        },
        // the queue fails for that alone, and ends with the subscription
        left: Effect.ignore(Effect.andThen(Queue.await(listener.queue), Effect.never)),
      })),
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
 */
export const make = ({ items, ...connection }: Connection): Subscriptions["Service"] =>
  over({
    ...connection,
    listen: Effect.map(PubSub.subscribe(items), (subscription) => ({
      of: (id) => of(Stream.fromSubscription(subscription), id),
      left: Effect.never,
    })),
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
  ): Effect.fn.Return<Opened & Pick<Incoming, "left">, Error, Scope.Scope> {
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
    return { id, items: incoming.of(id), left: incoming.left };
  });

  /** What is made of the subscription the node took, on each connection. */
  const onEach =
    <A>(
      use: (opened: Opened & Pick<Incoming, "left">) => Stream.Stream<A, Error>,
      onOne: (made: Stream.Stream<A, Error>) => Stream.Stream<A, Error> = identity,
    ) =>
    (params: ReadonlyArray<unknown>): Stream.Stream<A, Error> =>
      connections.pipe(
        Stream.switchMap((live) => {
          const taken = Effect.map(openOn(live, params), use);
          return onOne(
            Stream.unwrap(
              replaced
                ? // The connection went before the node answered: the next one takes over.
                  Effect.catchIf(taken, isGone, () => Effect.succeed(Stream.never))
                : taken,
            ),
          );
        }),
      );

  return remaking(
    {
      subscribe: onEach((opened) => opened.items),
      // One is said once, and held until the next connection or until nobody listens. A reader who was
      // too far behind is given another: what the first one left out is read as after a connection.
      opened: onEach(
        ({ left, ...opened }) =>
          Stream.concat(Stream.succeed(opened), Stream.fromEffectDrain(left)),
        Stream.forever,
      ),
    },
    // Over the same connection, with `eth_subscribe` and `eth_unsubscribe` sent another way.
    (through) => over({ ...connection, request: through(request) }),
  );
};
