import { Context, Effect, Layer, Stream } from "effect";
import * as Socket from "effect/socket/Socket";
import { type Connector, located } from "./connector.ts";
import * as Framing from "./framing.ts";
import * as Liveness from "./liveness.ts";
import { Subscriptions, Transport } from "./service.ts";
import * as SocketTransport from "./socket.ts";
import { remade, remaking, type Through } from "./through.ts";
import { asked, named, reveal, sealing, type Url } from "./url.ts";
import { platform, WebSocketConstructor } from "./webSocketConstructor.ts";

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
        return Context.make(Transport, { request: sealedRequest(transport.request) }).pipe(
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
 * A constructor that sends the user and the password of a URL, `wss://user:password@host`. The one of
 * Node leaves them out with no word. It takes headers in the place of the protocols, as those of Bun
 * and Deno do, and they are the `Authorization` header there. A browser throws on headers: it is
 * given the URL as it is. So is the constructor of a program.
 */
const authorized =
  (construct: Construct): Construct =>
  (at, protocols) => {
    const { authorization, url } = asked(at);
    if (authorization === undefined || construct !== platform) return construct(at, protocols);
    try {
      return new globalThis.WebSocket(url, { headers: { authorization } } as unknown as string);
    } catch {
      return construct(at, protocols);
    }
  };

/** Gives the constructor of the reference to what asks Effect's service for one. */
const constructing = <A, E, R>(
  sockets: Layer.Layer<A, E, R>,
): Layer.Layer<A, E, Exclude<R, Socket.WebSocketConstructor>> =>
  // made at each call: a layer kept in a constant is built once for a whole program, with the
  // constructor of the first part of it that asks
  Layer.provide(
    sockets,
    Layer.effect(Socket.WebSocketConstructor)(Effect.map(WebSocketConstructor, authorized)),
  );

/** The layer of the WebSocket transport: the node at `url`, whatever its chain. */
export const layer = (
  url: Url | URL,
  options?: SocketTransport.Options,
): Layer.Layer<Transport | Subscriptions> =>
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

const connector = located({
  verb: "Transport.webSocket",
  schemes,
  // no chain has a public URL of a WebSocket that is used for it
  instead: () => "use Transport.http",
});

/**
 * Transport: one WebSocket connection to `url`, which also serves subscriptions, for the chain
 * it is piped into: `base.pipe(Transport.webSocket(url))`. It sends a keep-alive call every 30
 * seconds unless told otherwise. It needs nothing else.
 *
 * The connection is a `WebSocket` of the platform, which browsers, Node 22, Bun and Deno have. The
 * reference `Transport.WebSocketConstructor`, given to the layer, makes another in its place.
 *
 * A failure names a `url` by its host. One given as a `Redacted` is a secret: no failure
 * holds it, host included.
 */
export const webSocket = (
  url: Url | URL,
  options?: SocketTransport.Options,
): Connector<never, Transport | Subscriptions> =>
  connector(url, layer(url, options), options?.timeout);
