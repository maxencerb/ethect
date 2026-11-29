import { NodeServices, NodeSocket } from "@effect/platform-node";
import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { Socket } from "effect/socket";
import { Transport } from "../../src/index.ts";
import { AnvilNode } from "../../src/testing.ts";
import * as WalletProvider from "./walletProvider.ts";

const overNode = <A, E, R>(make: (node: AnvilNode.AnvilNode["Service"]) => Layer.Layer<A, E, R>) =>
  Layer.unwrap(Effect.map(AnvilNode.AnvilNode, make));

const webSocket = overNode((node) => Transport.webSocket(node.wsUrl)).pipe(
  Layer.provide(Socket.layerWebSocketConstructorGlobal),
);

/** The transports that can push, each reaching the `AnvilNode` in context. */
export const push = {
  webSocket,
  ipc: overNode((node) =>
    Transport.ipc().pipe(Layer.provide(NodeSocket.layerNet({ path: node.ipcPath }))),
  ),
  eip1193: Layer.unwrap(Effect.map(WalletProvider.make, Transport.eip1193)).pipe(
    Layer.provide(webSocket),
  ),
};

/** Every transport, each reaching the `AnvilNode` in context. */
export const all = {
  http: overNode((node) => Transport.http(node.httpUrl)).pipe(Layer.provide(FetchHttpClient.layer)),
  ...push,
};

/** A fresh anvil, started with the given options. */
export const node = (options?: AnvilNode.Options) =>
  AnvilNode.layer(options).pipe(Layer.provide(NodeServices.layer));

/** A fresh anvil. */
export const Node = node();
