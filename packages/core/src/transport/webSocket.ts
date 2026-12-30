import { Context, Effect, Layer, Stream } from "effect";
import * as Socket from "effect/socket/Socket";
import { type Connector, located } from "./connector.ts";
import * as Framing from "./framing.ts";
import * as Liveness from "./liveness.ts";
import { goingTo } from "./nodes.ts";
import { Subscriptions, Transport } from "./service.ts";
import * as SocketTransport from "./socket.ts";
import { remade, remaking, type Through } from "./through.ts";
import { asked, cleaning, named, reveal, sealing, type Url } from "./url.ts";

/**
 * The same transport, whose failures do not hold its URL: those of a call and
 * those of a subscription.
 */
const sealed =
  (url: Url | URL) =>
  <R>(
    layer: Layer.Layer<Transport | Subscriptions, never, R>,
  ): Layer.Layer<Transport | Subscriptions, never, R> => {
    const seal = sealing(url);
    const sealedRequest: Through = (request) => (method, params) =>
      Effect.mapError(request(method, params), seal);
    const sealedOver = (subscriptions: Subscriptions["Service"]): Subscriptions["Service"] =>
      remaking(
        {
          subscribe: (params) => Stream.mapError(subscriptions.subscribe(params), seal),
          opened: (params) =>
            subscriptions.opened(params).pipe(
              Stream.map(({ id, items }) => ({ id, items: Stream.mapError(items, seal) })),
              Stream.mapError(seal),
            ),
        },
        // What the calls are sent through is given the failures of the node as its caller
        // is: without the URL.
        (through) =>
          sealedOver(remade(subscriptions, (request) => through(sealedRequest(request)))),
      );
    return Layer.effectContext(
      Effect.map(Layer.build(layer), (context) => {
        const transport = Context.get(context, Transport);
        const subscriptions = Context.get(context, Subscriptions);
        const service = goingTo(
          { request: sealedRequest(transport.request) },
          { name: named(url), clean: cleaning(url) },
        );
        return Context.make(Transport, service).pipe(
          Context.add(
            Subscriptions,
            // the connection is the same one: what is known of it is known of this too
            Liveness.mark(sealedOver(subscriptions), Liveness.of(subscriptions)),
          ),
        );
      }),
    );
  };

type Construct = Socket.WebSocketConstructor["Service"];

/**
 * A constructor that sends the user and the password of a URL, `wss://user:password@host`. A
 * `WebSocket` may leave them out with no word, as the one of Node does. They are the `Authorization`
 * header, where the constructor takes headers in the place of the protocols. One that throws on
 * them, as in a browser, is given the URL alone. They are in the URL either way, for a constructor
 * that reads them there.
 */
const authorized =
  (construct: Construct): Construct =>
  (at, protocols) => {
    const { authorization } = asked(at);
    if (authorization === undefined) return construct(at, protocols);
    try {
      return construct(at, { headers: { authorization } });
    } catch {
      return construct(at, protocols);
    }
  };

/** The sockets of a layer, made with the constructor of the program: see `authorized`. */
const constructing = <A, E>(
  sockets: Layer.Layer<A, E, Socket.WebSocketConstructor>,
): Layer.Layer<A, E, Socket.WebSocketConstructor> =>
  // made at each call: a layer kept in a constant is built once for a whole program, with the
  // constructor of the first part of it that asks
  Layer.provide(
    sockets,
    Layer.effect(Socket.WebSocketConstructor)(Effect.map(Socket.WebSocketConstructor, authorized)),
  );

/** The layer of the WebSocket transport: the node at `url`, whatever its chain. */
export const layer = (
  url: Url | URL,
  options?: SocketTransport.Options,
): Layer.Layer<Transport | Subscriptions, never, Socket.WebSocketConstructor> =>
  SocketTransport.layer(
    Framing.messages,
    named(url),
    { keepAlive: "30 seconds", ...options },
    sealing(url),
  ).pipe(
    // asked for at each connection: a secret URL is unwrapped there, and nowhere else
    Layer.provide(constructing(Socket.layerWebSocket(Effect.sync(() => String(reveal(url)))))),
    sealed(url),
  );

/** How the URL of a WebSocket starts. */
export const schemes = "wss://, or ws://";

const connector = located({ kind: "webSocket", schemes });

/**
 * Transport: one WebSocket connection to a node, which also serves subscriptions, for the chain it is
 * piped into: the one at `url`, `base.pipe(Transport.webSocket(url))`, or the one that the chain names,
 * `anvil.pipe(Transport.webSocket())`. It sends a keep-alive call every 30 seconds unless told
 * otherwise.
 *
 * It opens with the `WebSocketConstructor` in context: `Socket.layerWebSocketConstructorGlobal`
 * where there is a global `WebSocket`, as in browsers, Node 22, Bun and Deno, or the one of your
 * platform, such as `NodeSocket.layerWebSocketConstructor`. Of the two on Node, only that one sends
 * the user and the password of a URL, `wss://user:password@host`.
 *
 * A failure names a `url` by its host. One given as a `Redacted` is a secret: no failure
 * holds it, host included.
 */
export const webSocket: {
  /**
   * Transport: one WebSocket connection to the node that the chain names, the first URL of its
   * `rpc.webSocket`: `anvil.pipe(Transport.webSocket())`. It also serves subscriptions.
   *
   * Many chains name none, as `mainnet` and `base`: the layer then fails with `TransportUnknownChain`.
   *
   * It opens with the `WebSocketConstructor` in context, such as
   * `Socket.layerWebSocketConstructorGlobal`.
   */
  (): Connector<Socket.WebSocketConstructor, Transport | Subscriptions>;
  /**
   * Transport: one WebSocket connection to `url`, which also serves subscriptions, for the chain it is
   * piped into: `base.pipe(Transport.webSocket(url))`.
   *
   * It opens with the `WebSocketConstructor` in context, such as
   * `Socket.layerWebSocketConstructorGlobal`. A failure names `url` by its host. One given as a
   * `Redacted` is a secret: no failure holds it.
   */
  (
    url: Url | URL,
    options?: SocketTransport.Options,
  ): Connector<Socket.WebSocketConstructor, Transport | Subscriptions>;
} = (...given: [] | [url: Url | URL, options?: SocketTransport.Options | undefined]) => {
  if (given.length === 0) return connector.own(layer);
  const [url, options] = given;
  return connector.at(url, layer(url, options), options?.timeout);
};
