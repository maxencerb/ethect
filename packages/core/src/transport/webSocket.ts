import { Layer } from "effect";
import * as Socket from "effect/socket/Socket";
import * as Framing from "./framing.ts";
import type { Subscriptions, Transport } from "./service.ts";
import * as SocketTransport from "./socket.ts";
import { reveal, type Url } from "./url.ts";

/**
 * A transport over one WebSocket connection to `url`, which also serves
 * subscriptions. It sends a keep-alive call every 30 seconds unless told
 * otherwise.
 *
 * The WebSocket implementation comes from context: provide
 * `Socket.layerWebSocketConstructorGlobal` where a global `WebSocket` exists
 * (browsers, Node 22+, Bun, Deno), or a constructor from the platform package.
 */
export const webSocket = (
  url: Url,
  options?: SocketTransport.Options,
): Layer.Layer<Transport | Subscriptions, never, Socket.WebSocketConstructor> =>
  SocketTransport.layer(Framing.messages, { keepAlive: "30 seconds", ...options }).pipe(
    Layer.provide(Socket.layerWebSocket(reveal(url))),
  );
