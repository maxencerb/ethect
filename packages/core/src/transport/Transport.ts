/**
 * Transports carry JSON-RPC calls to a node or wallet. A transport is said for a chain:
 * `base.pipe(Transport.http(url))` is the chain with how it is reached, and
 * {@link layer} or {@link chains} make the `Layer` of it, which provides {@link Transport},
 * and {@link Subscriptions} when it can push.
 *
 * ```text
 * one node             Transport.http(url), webSocket(url), ipc(), eip1193(provider)
 * the chain's own      Transport.http(), webSocket()
 * by the environment   Transport.httpConfig(config), webSocketConfig(config)
 * several, as one      Transport.fallback([…]), weighted([…]), routed([…], route)
 * one of your own      Transport.fromLayer(layer)
 * around its requests  Transport.wrap({ init, request }), Transport.measured
 * around what it       Transport.wrapSubscriptions({ init, subscribe }),
 * pushes               Transport.measuredSubscriptions
 * ```
 *
 * What opens the connection is given to that layer: an `HttpClient` for HTTP, such as
 * `FetchHttpClient.layer`, and a `Socket.WebSocketConstructor` for a WebSocket, such as
 * `Socket.layerWebSocketConstructorGlobal`.
 *
 * A transport of your own is a layer providing the same: `Transport` is one
 * function, and {@link subscriptionsOver} makes `Subscriptions` from a way to
 * send calls and the items pushed.
 */
import {
  type Duration,
  type Effect,
  type Layer,
  type PubSub,
  type Redacted,
  type Schedule,
  Schema,
  type Scope,
  type Stream,
} from "effect";
import type * as Chain from "../chain/Chain.ts";
import type { RpcError } from "../errors/RpcError.ts";
import { rpcError, transportError } from "../errors/schemas.ts";
import type { TransportError } from "../errors/TransportError.ts";
import type { Chains, TransportUnknownChain } from "./chains.ts";
import type { Subscriptions, Transport } from "./service.ts";

export { chainId } from "../internal/chainId.ts";
export {
  bare,
  bareChains,
  Chains,
  chains,
  fromChains,
  layer,
  on,
  TransportUnknownChain as UnknownChain,
} from "./chains.ts";
export { httpConfig, webSocketConfig } from "./config.ts";
export { fromLayer } from "./connector.ts";
export { fallback } from "./fallback.ts";
export { eip1193 } from "./provider.ts";
export { http } from "./http.ts";
export { ipc } from "./ipc.ts";
export { measured } from "./measured.ts";
export { measuredSubscriptions } from "./measuredSubscriptions.ts";
export { metrics } from "./metrics.ts";
export { isTransient } from "./failures.ts";
export { isNodeFailure } from "./nodeFailure.ts";
export { Retries } from "./retries.ts";
export { Subscriptions, Transport } from "./service.ts";
export { make as subscriptionsOver } from "./subscriptions.ts";
export { Timeout } from "./timeout.ts";
export { routed } from "./routed.ts";
export { webSocket } from "./webSocket.ts";
export { weighted } from "./weighted.ts";
export { wrap } from "./wrap.ts";
export { wrapSubscriptions } from "./wrapSubscriptions.ts";

/** What a transport can fail with. */
export type Error = RpcError | TransportError;

/**
 * Schema: reads and writes an {@link Error}: an `RpcError` or a `TransportError`, each written as
 * its tag and its fields, and read back as its class.
 */
export const Error = Schema.Union([rpcError(), transportError()]);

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
   * read. Up to 10,000 of them wait: a reader that is further behind is given
   * those, and then the next one comes.
   */
  readonly items: Stream.Stream<unknown, Error>;
}

/**
 * Where a node is. A `Redacted` URL is a secret, such as one with an API key in it: nothing
 * of it is written in a failure, a log or a span. A plain string is written by its host.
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
  /**
   * Whether each request carries the trace it is part of, in the headers `traceparent` and
   * `b3`: for a node of your own that records traces. `false` by default. The parent they name
   * is the span of the request, `POST`. One request has one trace: a batch carries the trace of
   * its first call. From a page, many nodes refuse a request that has them.
   */
  readonly traceHeaders?: boolean;
  /**
   * Headers sent with each request, such as the key of a node: `{ "x-api-key": key }`. A value
   * may be `Redacted`. None is in a failure, a log or a span. From a page, the browser first asks
   * the node whether it takes them.
   */
  readonly headers?: Readonly<Record<string, string | Redacted.Redacted<string>>>;
  /**
   * How long the node has to answer one request, its body included. 30 seconds by default, and
   * `"Infinity"` for no limit. The reference `Transport.Timeout` comes before it, for one call.
   */
  readonly timeout?: Duration.Input;
  /**
   * The most bytes that are read of one answer, once decompressed: a longer one fails with the
   * reason `MalformedResponse`. 256 MiB by default, which is above what the nodes themselves send at
   * most, and `Infinity` for no limit. A server that asks nodes it does not know can say less.
   */
  readonly maxAnswerBytes?: number;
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
   * when the node does not answer before the next one is due. While a call sent
   * before is still waited for, it keeps the connection.
   */
  readonly keepAlive?: Duration.Input | false;
  /**
   * How long the node has to answer one request, the wait for a connection included. 30 seconds
   * by default, and `"Infinity"` for no limit. The reference `Transport.Timeout` comes before it,
   * for one call.
   */
  readonly timeout?: Duration.Input;
  /**
   * The most characters that are read of one message of the node: a longer one ends the connection.
   * No more than these wait for a slow reader of a subscription. 256 MiB by default, and `Infinity`
   * for no limit.
   */
  readonly maxAnswerBytes?: number;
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

/**
 * A chain with how it is reached: what a connector makes of a chain. `R` is what its
 * transport needs, such as the `HttpClient` of `Transport.http`, and `Provided` what it
 * gives: `Transport`, and `Subscriptions` too when it can push.
 */
export interface Connected<R = never, Provided = Transport> extends Chain.Chain {
  readonly transport: Layer.Layer<Provided, never, R>;
}

/**
 * A transport before it is told its chain: `Transport.http(url)`. A chain is piped into it,
 * `base.pipe(Transport.http(url))`, and the result is the same chain with that transport, in
 * place of any it had. Alone it is no layer: a transport that was not told its chain does not
 * compile where a layer is wanted.
 */
export type Connector<R = never, Provided = Transport> = (
  chain: Chain.Chain,
) => Connected<R, Provided>;

/** What the transport of a chain needs: an `HttpClient` for one over HTTP. */
export type Needs<Entry> = Entry extends Connected<infer R, any> ? R : never;

/**
 * What the transport of a chain gives: `Transport`, and `Subscriptions` when it can push. Of a
 * condition, `url ? base.pipe(Transport.webSocket(url)) : base.pipe(Transport.http())`, it is
 * what both sides give.
 */
export type Provides<Entry> = [Entry] extends [Connected<any, Transport | Subscriptions>]
  ? Transport | Subscriptions
  : Transport;

/** What a transport made of several gives: `Subscriptions` when one of them can push. */
export type ProvidesSome<Members extends ReadonlyArray<Connector<any, any>>> = {
  [Index in keyof Members]: Provides<ReturnType<Members[Index]>>;
}[number];

/** A request as a merged transport sees it. */
export interface Request {
  readonly method: string;
  readonly params: Params;
}

/** One of the transports of a merged one, built and checked against the chain. */
export interface Member {
  /** Its place in the list. */
  readonly index: number;
  /** Where it goes: the host of its URL, or `<redacted:RPC_URL>` for one that this variable says. */
  readonly name: string;
  /** Sends a request to this member alone. */
  readonly request: (request: Request) => Effect.Effect<unknown, Error>;
}

/** How `Transport.fallback` and `Transport.weighted` move on from a member that fails. */
export interface Retrying {
  /**
   * Which failures move on to the next member. By default {@link isNodeFailure}: the node
   * was not reached, or cannot serve the call. A revert or bad params is the answer, and
   * another node gives the same one. Of what sends a transaction, all but a known refusal
   * moves on too.
   */
  readonly while?: (error: Error) => boolean;
  /** @deprecated It is `while`, as `Transport.Retries` has it. */
  readonly when?: "It is `while`, as `Transport.Retries` has it";
  /**
   * How long a member that failed is asked after the others. 30 seconds by default, and `0`
   * for never.
   */
  readonly cooldown?: Duration.Input;
}

/**
 * What `Transport.wrap` tells each request, and `Transport.wrapSubscriptions` each
 * subscription: where it goes, and the model of that transport.
 */
export interface Self<Model> {
  /** The chain the transport is for. */
  readonly chain: Chain.Chain;
  /**
   * Where the transport goes, and never its URL: the host of the URL, `<redacted:RPC_URL>` for a
   * secret one that this variable says, `ipc`, `eip1193`, `custom` for a transport you wrote, and
   * `fallback(a.example, b.example)` for a merged one.
   */
  readonly transport: string;
  /** What `init` made for this transport. `undefined` for a wrap that has no `init`. */
  readonly model: Model;
}

/**
 * What `Transport.wrap` and `Transport.wrapSubscriptions` give: a function of a chain that
 * gives the chain with its transport wrapped. `R` is what the wrap needs, beside what the
 * transport it wraps needs. The transport pushes when the one it wraps does.
 *
 * ```ts
 * base.pipe(Transport.http(url), logged); // after a transport
 * Transport.fallback([flow(Transport.http(url), logged), Transport.http(backup)]); // one member
 * ```
 *
 * A wrap is no connector: it has to be told which transport it wraps. So a chain alone does not
 * compile, `mainnet.pipe(logged)`, and neither does a wrap alone in the list of a merged
 * transport: `flow(Transport.http(url), logged)` is the member.
 */
export type Wrap<R = never> = <C extends Connected<any, any>>(
  chain: C,
) => Connected<Needs<C> | R, Provides<C>>;

/** An effect or a stream, on one of the chains. */
export type On<Self> =
  Self extends Stream.Stream<infer A, infer E, infer R>
    ? Stream.Stream<A, E | TransportUnknownChain, Exclude<R, Transport> | Chains>
    : Self extends Effect.Effect<infer A, infer E, infer R>
      ? Effect.Effect<A, E | TransportUnknownChain, Exclude<R, Transport> | Chains>
      : never;
