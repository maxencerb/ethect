import { Context } from "effect";
import type * as Socket from "effect/socket/Socket";

/** The WebSocket of the platform. */
export const platform: Socket.WebSocketConstructor["Service"] = (url, options) =>
  new globalThis.WebSocket(url, options as string | Array<string> | undefined);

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
    { defaultValue: () => platform },
  );
