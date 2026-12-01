/**
 * The two services every method is written against. A transport implements
 * `Transport`, and `Subscriptions` too when its connection can push.
 */
import { Context, type Effect, type Stream } from "effect";
import type { RpcError } from "../errors/RpcError.ts";
import type { TransportError } from "../errors/TransportError.ts";
import type { Params } from "./jsonRpc.ts";

/** What a transport can fail with. */
export type Error = RpcError | TransportError;

/** Sends JSON-RPC calls to a node or wallet. */
export class Transport extends Context.Service<
  Transport,
  {
    /** Sends one call and returns its `result` as the node sent it. */
    readonly request: (method: string, params: Params) => Effect.Effect<unknown, Error>;
  }
>()("@ethect/core/Transport") {}

/**
 * A subscription as the node holds it on one connection: what it answered `eth_subscribe`
 * with, and what it pushes from then on.
 */
export interface Opened {
  /** The id the node gave the subscription: its answer to `eth_subscribe`. */
  readonly id: string;
  /**
   * The items the node pushes under that id, for as long as the subscription
   * is held: until the next one comes. They are listened to from before the
   * request, so none pushed after the answer is missed, however late this is
   * read.
   */
  readonly items: Stream.Stream<unknown, Error>;
}

/** Opens `eth_subscribe` subscriptions. Provided by transports that can push. */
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
     * stream ends, and fails as `eth_subscribe` does when the node refuses it.
     */
    readonly opened: (params: ReadonlyArray<unknown>) => Stream.Stream<Opened, Error>;
    /**
     * An identifier each time a connection is established: the one that is
     * open now, at once, then each one that replaces it. A transport with a
     * single connection emits once. It fails when no connection will be made
     * again.
     *
     * A connection is there before any subscription is taken on it: to read
     * what a subscription missed, wait for `opened`.
     */
    readonly connections: Stream.Stream<number, Error>;
  }
>()("@ethect/core/Subscriptions") {}
