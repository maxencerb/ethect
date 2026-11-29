import type { Layer } from "effect";
import type * as Socket from "effect/socket/Socket";
import * as Framing from "./framing.ts";
import type { Subscriptions, Transport } from "./service.ts";
import * as SocketTransport from "./socket.ts";

/**
 * A transport over the node's IPC socket, which also serves subscriptions.
 *
 * The socket comes from context, since opening one is the platform's job:
 * `NodeSocket.layerNet({ path })` from `@effect/platform-node`, or the Bun
 * equivalent.
 */
export const ipc = (
  options?: SocketTransport.Options,
): Layer.Layer<Transport | Subscriptions, never, Socket.Socket> =>
  SocketTransport.layer(Framing.stream, options);
