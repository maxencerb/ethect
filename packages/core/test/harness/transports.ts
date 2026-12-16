import { NodeServices, NodeSocket } from "@effect/platform-node";
import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { Socket } from "effect/socket";
import { anvil } from "../../src/chains.ts";
import { Call, Transport } from "../../src/index.ts";
import { AnvilNode } from "../../src/testing.ts";
import * as WalletProvider from "./walletProvider.ts";

/**
 * How the transports of the harness keep answers: each transport has its own memory, so that a
 * test that deploys at an address another test used reads its own contract. The cache is still
 * exercised by every test.
 */
export const unshared = Call.caching({ shared: false });

const overNode = <A, E, R>(make: (node: AnvilNode.AnvilNode["Service"]) => Layer.Layer<A, E, R>) =>
  Layer.unwrap(Effect.map(AnvilNode.AnvilNode, (node) => Layer.merge(make(node), unshared)));

/**
 * The transport of a connector alone, for the suites of what a transport sends: its node is
 * not asked which chain it is on, and nothing is known of its chain.
 */
export const alone = <R, Provided>(
  connector: Transport.Connector<R, Provided>,
): Layer.Layer<Provided, never, R> => connector(anvil).transport;

const webSocket = overNode((node) =>
  Transport.layer(anvil.pipe(Transport.webSocket(node.wsUrl))),
).pipe(Layer.provide(Socket.layerWebSocketConstructorGlobal));

/** The transports that can push, each reaching the `AnvilNode` in context. */
export const push = {
  webSocket,
  ipc: overNode((node) =>
    Transport.layer(anvil.pipe(Transport.ipc())).pipe(
      Layer.provide(NodeSocket.layerNet({ path: node.ipcPath })),
    ),
  ),
  eip1193: Layer.unwrap(
    Effect.map(WalletProvider.make, (provider) =>
      Layer.merge(Transport.layer(anvil.pipe(Transport.eip1193(provider))), unshared),
    ),
  ).pipe(Layer.provide(webSocket)),
};

/** Every transport, each reaching the `AnvilNode` in context. */
export const all = {
  http: overNode((node) => Transport.layer(anvil.pipe(Transport.http(node.httpUrl)))).pipe(
    Layer.provide(FetchHttpClient.layer),
  ),
  ...push,
};

/** A fresh anvil, started with the given options. */
export const node = (options?: AnvilNode.Options) =>
  AnvilNode.layer(options).pipe(Layer.provide(NodeServices.layer));

/** A fresh anvil. */
export const Node = node();
