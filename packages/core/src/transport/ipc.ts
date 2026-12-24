import type * as Socket from "effect/socket/Socket";
import { type Connector, fromLayer, named } from "./connector.ts";
import * as Framing from "./framing.ts";
import type { Subscriptions, Transport } from "./service.ts";
import * as SocketTransport from "./socket.ts";

/**
 * Transport: the node's IPC socket, which also serves subscriptions, for the chain it is piped
 * into: `mainnet.pipe(Transport.ipc())`.
 *
 * The socket comes from context, since opening one is the platform's job:
 * `NodeSocket.layerNet({ path })` from `@effect/platform-node`, or the Bun
 * equivalent.
 */
export const ipc = (
  options?: SocketTransport.Options,
): Connector<Socket.Socket, Transport | Subscriptions> =>
  fromLayer(
    named(SocketTransport.layer(Framing.stream, "The node", options), {
      name: "ipc",
      timeout: options?.timeout,
    }),
  );
