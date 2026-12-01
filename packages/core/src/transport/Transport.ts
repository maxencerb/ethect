/**
 * Transports carry JSON-RPC calls to a node or wallet. Each one is a `Layer`
 * providing {@link Transport}, and {@link Subscriptions} when it can push.
 *
 * A transport of your own is a layer providing the same: `Transport` is one
 * function, and {@link subscriptionsOver} makes `Subscriptions` from a way to
 * send calls and the items pushed.
 */
export { chainId } from "../internal/chainId.ts";
export { Chains, chains, on, type On, UnknownChain } from "./chains.ts";
export { eip1193 } from "./provider.ts";
export { http, type Options as HttpOptions } from "./http.ts";
export { ipc } from "./ipc.ts";
export type { Params } from "./jsonRpc.ts";
export { type Error, type Opened, Subscriptions, Transport } from "./service.ts";
export type { Options as SocketOptions } from "./socket.ts";
export {
  type Connection as PushConnection,
  type Item as PushedItem,
  make as subscriptionsOver,
} from "./subscriptions.ts";
export type { Url } from "./url.ts";
export { webSocket } from "./webSocket.ts";
