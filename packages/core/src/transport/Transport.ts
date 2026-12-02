/**
 * Transports carry JSON-RPC calls to a node or wallet. Each one is a `Layer`
 * providing {@link Transport}, and {@link Subscriptions} when it can push.
 *
 * A transport of your own is a layer providing the same: `Transport` is one
 * function, and {@link subscriptionsOver} makes `Subscriptions` from a way to
 * send calls and the items pushed.
 */
import {
  type Duration,
  type Effect,
  type PubSub,
  type Redacted,
  type Schedule,
  Schema,
  type Scope,
  type Stream,
} from "effect";
import { RpcError } from "../errors/RpcError.ts";
import { TransportError } from "../errors/TransportError.ts";
import type { Chains, TransportUnknownChain } from "./chains.ts";
import type { Transport } from "./service.ts";

export { chainId } from "../internal/chainId.ts";
export { Chains, chains, on, TransportUnknownChain as UnknownChain } from "./chains.ts";
export { eip1193 } from "./provider.ts";
export { http } from "./http.ts";
export { ipc } from "./ipc.ts";
export { Subscriptions, Transport } from "./service.ts";
export { make as subscriptionsOver } from "./subscriptions.ts";
export { webSocket } from "./webSocket.ts";

/** What a transport can fail with. */
export type Error = RpcError | TransportError;

/**
 * The Schema of {@link Error}: an `RpcError` or a `TransportError`, each written as its tag
 * and its fields, and read back as its class.
 */
export const Error = Schema.Union([RpcError, TransportError]);

/** The `params` of a request: positional, or by name for the few methods that want an object. */
export type Params = ReadonlyArray<unknown> | { readonly [name: string]: unknown };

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

/**
 * Where a node is. A plain string says the URL is not a secret. A `Redacted` one (a URL
 * with an API key in it) is never written anywhere: not in a failure, a log or a span.
 */
export type Url = string | Redacted.Redacted<string>;

/** How the HTTP transport sends calls. */
export interface HttpOptions {
  /**
   * Sends the calls made within `window` of each other as one JSON-RPC batch,
   * of at most `maxSize` calls (1000 by default). The default window is the
   * current tick: calls started together, as by `Effect.all` with
   * `concurrency: "unbounded"`, share a request.
   */
  readonly batch?: {
    readonly window?: Duration.Input;
    readonly maxSize?: number;
  };
}

/** How a socket transport behaves over the life of its connection. */
export interface SocketOptions {
  /**
   * The pauses between attempts to connect, after one fails or a connection
   * ends within 5 seconds of opening. Defaults to an exponential backoff
   * capped at 5 seconds, forever. A connection that lasted longer is replaced
   * at once, and the schedule starts over. When the schedule ends, the
   * transport gives up: calls and subscriptions fail from then on.
   */
  readonly reconnect?: Schedule.Schedule<unknown, TransportError>;
  /**
   * Calls `net_version` this often to keep the connection open, and reconnects
   * when the node does not answer before the next one is due.
   */
  readonly keepAlive?: Duration.Input | false;
}

/** An item a node pushed, under the id of the subscription it is for. */
export interface PushedItem {
  readonly subscription: string;
  readonly result: unknown;
}

/** What a connection that can push offers, from which `eth_subscribe` streams are built. */
export interface PushConnection {
  /** Sends a call over the connection: `eth_subscribe` and `eth_unsubscribe` go through it. */
  readonly request: Transport["Service"]["request"];
  /** Every item the connection receives, whatever its subscription. */
  readonly items: PubSub.PubSub<PushedItem>;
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

/** An effect or a stream, on one of the chains. */
export type On<Self> =
  Self extends Stream.Stream<infer A, infer E, infer R>
    ? Stream.Stream<A, E | TransportUnknownChain, Exclude<R, Transport> | Chains>
    : Self extends Effect.Effect<infer A, infer E, infer R>
      ? Effect.Effect<A, E | TransportUnknownChain, Exclude<R, Transport> | Chains>
      : never;
