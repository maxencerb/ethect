import { Context, Effect, Layer, Redacted, Stream } from "effect";
import * as Socket from "effect/socket/Socket";
import * as Framing from "./framing.ts";
import { Subscriptions, Transport } from "./service.ts";
import * as SocketTransport from "./socket.ts";
import { reveal, sealing, type Url } from "./url.ts";

/**
 * The same transport for a URL that is a secret: every failure of a call, of a
 * subscription and of the connection leaves without the URL. A plain URL is
 * not a secret, and its transport is left as it is.
 */
const sealed =
  (url: Url) =>
  <R>(
    layer: Layer.Layer<Transport | Subscriptions, never, R>,
  ): Layer.Layer<Transport | Subscriptions, never, R> => {
    if (!Redacted.isRedacted(url)) return layer;
    const seal = sealing(url);
    return Layer.effectContext(
      Effect.map(Layer.build(layer), (context) => {
        const transport = Context.get(context, Transport);
        const subscriptions = Context.get(context, Subscriptions);
        return Context.make(Transport, {
          request: (method, params) => Effect.mapError(transport.request(method, params), seal),
        }).pipe(
          Context.add(Subscriptions, {
            subscribe: (params) => Stream.mapError(subscriptions.subscribe(params), seal),
            opened: (params) =>
              subscriptions.opened(params).pipe(
                Stream.map(({ id, items }) => ({ id, items: Stream.mapError(items, seal) })),
                Stream.mapError(seal),
              ),
            connections: Stream.mapError(subscriptions.connections, seal),
          }),
        );
      }),
    );
  };

/**
 * A transport over one WebSocket connection to `url`, which also serves
 * subscriptions. It sends a keep-alive call every 30 seconds unless told
 * otherwise.
 *
 * The WebSocket implementation comes from context: provide
 * `Socket.layerWebSocketConstructorGlobal` where a global `WebSocket` exists
 * (browsers, Node 22+, Bun, Deno), or a constructor from the platform package.
 *
 * A `url` given as a `Redacted` is a secret: no failure holds it.
 */
export const webSocket = (
  url: Url,
  options?: SocketTransport.Options,
): Layer.Layer<Transport | Subscriptions, never, Socket.WebSocketConstructor> =>
  SocketTransport.layer(Framing.messages, { keepAlive: "30 seconds", ...options }).pipe(
    // asked for at each connection: a secret URL is unwrapped there, and nowhere else
    Layer.provide(Socket.layerWebSocket(Effect.sync(() => reveal(url)))),
    sealed(url),
  );
