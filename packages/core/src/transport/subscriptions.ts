import { type Cause, Deferred, Effect, Exit, Fiber, PubSub, Queue, Scope, Stream } from "effect";
import { isGone } from "./failures.ts";
import * as JsonRpc from "./jsonRpc.ts";
import type { Error, Opened, Subscriptions } from "./service.ts";
import { remaking } from "./through.ts";
import type { PushConnection as Connection, PushedItem } from "./Transport.ts";

// Declared in the file of their module, `Transport`.
export type { PushConnection as Connection, PushedItem as Item } from "./Transport.ts";

/** How many items of a subscription wait for who reads them. */
const BEHIND = 10_000;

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
 *
 * What is pushed waits for who reads it, up to 10,000 items. A reader that is further behind is
 * given those, and then the subscription is taken again: what was pushed in between is missed, as
 * between two connections, and a warning is logged.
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
   * gave and the items it pushes under it, and `behind` is done when their reader has read what
   * waited, and missed the rest. The subscription is cancelled with its scope.
   */
  const openOn = Effect.fnUntraced(function* (
    live: number,
    params: ReadonlyArray<unknown>,
  ): Effect.fn.Return<
    { readonly opened: Opened; readonly behind: Effect.Effect<void> },
    Error,
    Scope.Scope
  > {
    // Listening starts before the request, so no item pushed right after
    // the node's answer is missed.
    const listening = yield* Scope.fork(yield* Effect.scope);
    const incoming = yield* Scope.provide(listen, listening);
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
    const waiting = yield* Queue.dropping<unknown, Cause.Done>(BEHIND);
    const behind = yield* Deferred.make<void>();
    let missed = false;
    yield* incoming.pipe(
      Stream.filter((item) => item.subscription === id),
      Stream.runForEachWhile(({ result }) =>
        Effect.tap(Queue.offer(waiting, result), (taken) => {
          if (taken) return Effect.void;
          missed = true;
          return Effect.logWarning(
            `${BEHIND} items of the subscription to ${String(params[0])} wait to be read. What comes after them is missed, and the subscription is taken again`,
          );
        }),
      ),
      // nobody listens from then on: what is pushed is kept nowhere
      Effect.ensuring(Scope.close(listening, Exit.void)),
      Effect.ensuring(Queue.end(waiting)),
      Effect.forkScoped,
    );
    const over = Stream.suspend(() =>
      missed ? Stream.fromEffect(Deferred.succeed(behind, undefined)) : Stream.empty,
    );
    return {
      opened: {
        id,
        items: Stream.concat(
          Stream.fromQueue(waiting),
          // the next one takes over
          Stream.flatMap(over, () => Stream.never),
        ),
      },
      behind: Deferred.await(behind),
    };
  });

  /** Each time the node takes the subscription: on each connection, and after a slow reader. */
  const opened = (params: ReadonlyArray<unknown>): Stream.Stream<Opened, Error> =>
    connections.pipe(
      Stream.switchMap((live) => {
        const taken = Effect.map(openOn(live, params), ({ behind, opened }) =>
          // one is said once, and held until the next one or until nobody listens
          Stream.concat(Stream.succeed(opened), Stream.fromEffectDrain(behind)),
        );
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

  return remaking(
    {
      opened,
      subscribe: (params) => Stream.switchMap(opened(params), ({ items }) => items),
    },
    // Over the same connection, with `eth_subscribe` and `eth_unsubscribe` sent another way.
    (through) => over({ ...connection, request: through(request) }),
  );
};
