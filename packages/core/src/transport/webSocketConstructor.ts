import { Context, Layer } from "effect";
import * as Socket from "effect/socket/Socket";

/**
 * Reference: how a WebSocket is made, `new WebSocket(url)` of the platform by default. A runtime
 * that has none, or a program that wants another, gives its own to the layer:
 *
 * ```ts
 * Layer.provide(live, Layer.succeed(Transport.WebSocketConstructor)((url) => new WS(url)));
 * ```
 *
 * It has the type of Effect's `Socket.WebSocketConstructor`. The service itself is not asked for:
 * `Layer.effect(Transport.WebSocketConstructor)(Socket.WebSocketConstructor)` gives it here.
 */
export const WebSocketConstructor: Context.Reference<Socket.WebSocketConstructor["Service"]> =
  Context.Reference<Socket.WebSocketConstructor["Service"]>(
    "@ethect/core/Transport/WebSocketConstructor",
    {
      defaultValue: () => (url, options) =>
        new globalThis.WebSocket(url, options as string | Array<string> | undefined),
    },
  );

/** Provides the constructor of the reference to what asks Effect's service for one. */
export const constructing = <A, E, R>(
  sockets: Layer.Layer<A, E, R>,
): Layer.Layer<A, E, Exclude<R, Socket.WebSocketConstructor>> =>
  // made at each call: a layer kept in a constant is built once for a whole program, with the
  // constructor of the first part of it that asks
  Layer.provide(sockets, Layer.effect(Socket.WebSocketConstructor)(WebSocketConstructor));
