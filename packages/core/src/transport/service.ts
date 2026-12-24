/**
 * The two services every method is written against. A transport implements
 * `Transport`, and `Subscriptions` too when its connection can push.
 */
import { Context, type Effect, type Stream } from "effect";
import type { Error, Opened, Params } from "./Transport.ts";

// Declared in the file of their module, `Transport`.
export type { Error, Opened } from "./Transport.ts";

/** Service: sends JSON-RPC calls to a node or wallet. */
export class Transport extends Context.Service<
  Transport,
  {
    /** Sends one call and returns its `result` as the node sent it. */
    readonly request: (method: string, params: Params) => Effect.Effect<unknown, Error>;
  }
>()("@ethect/core/Transport") {}

/** Service: opens `eth_subscribe` subscriptions. Provided by transports that can push. */
export class Subscriptions extends Context.Service<
  Subscriptions,
  {
    /**
     * Subscribes with the given `eth_subscribe` params and streams the items
     * the node pushes. The subscription is cancelled when the stream ends.
     *
     * It is `opened` for whoever does not need to know when the node took the
     * subscription: the items of each one, one connection after the other.
     */
    readonly subscribe: (params: ReadonlyArray<unknown>) => Stream.Stream<unknown, Error>;
    /**
     * The same subscription, said each time the node takes it: when it answers
     * `eth_subscribe` on the connection that is open, then on each one that
     * replaces it. From that answer on the node pushes, so what is read when
     * one comes, together with its `items`, misses nothing: neither what
     * happened while there was no connection, nor what happens while the
     * subscription is being made. The subscription is cancelled when the
     * stream ends. It fails as `eth_subscribe` does when the node refuses it,
     * and as the transport does when no connection will be made again.
     */
    readonly opened: (params: ReadonlyArray<unknown>) => Stream.Stream<Opened, Error>;
  }
>()("@ethect/core/Subscriptions") {}
