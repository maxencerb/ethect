import { NodeSocket } from "@effect/platform-node";
import { Effect, Layer } from "effect";
import type * as Chain from "../../src/chain/Chain.ts";
import { anvil } from "../../src/chains.ts";
import { RpcError, Transport } from "../../src/index.ts";
import { AnvilNode } from "../../src/testing.ts";
import { counted } from "./asked.ts";
import * as Leased from "./leased.ts";
import * as WalletProvider from "./walletProvider.ts";

// Every transport of the harness is given for `anvil`, a local chain: each keeps its own answers,
// so that a test that deploys at an address another test used reads its own contract. The cache
// is still exercised by every test.
const overNode = <A, E, R>(make: (node: AnvilNode.AnvilNode["Service"]) => Layer.Layer<A, E, R>) =>
  Layer.unwrap(Effect.map(AnvilNode.AnvilNode, make));

/**
 * The transport of a connector alone, for the suites of what a transport sends: its node is
 * not asked which chain it is on, and nothing is known of its chain.
 */
export const alone = <R, Provided>(
  connector: Transport.Connector<R, Provided>,
): Layer.Layer<Provided, never, R> => connector(anvil).transport;

const webSocket = AnvilNode.webSocket();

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
      Transport.layer(anvil.pipe(Transport.eip1193(provider))),
    ),
  ).pipe(Layer.provide(webSocket)),
};

/** The `AnvilNode` in context over HTTP, with the count of what it is asked. */
export const http = (chain?: Chain.Chain) => counted(AnvilNode.http(chain));

/** Every transport, each reaching the `AnvilNode` in context. */
export const all = {
  http: http(),
  ...push,
};

/** A node that says of each call it measures that it failed, and did not revert. */
export const halting = Effect.updateService(Transport.Transport, (inner) =>
  Transport.Transport.of({
    request: (method, params) =>
      method === "eth_estimateGas"
        ? Effect.fail(RpcError.fromWire({ code: -32003, message: "EVM error StackUnderflow" }))
        : inner.request(method, params),
  }),
);

/** An anvil with the given options, as new: see `leased.ts`. */
export const node = Leased.layer;

/** An anvil, as new. */
export const Node = node();

/** A wrap of requests that writes down what it is asked, under a name. */
export const noting = (name: string, seen: Array<string>) =>
  Transport.wrap({
    request: (request, next) =>
      Effect.suspend(() => {
        seen.push(`${name} ${request.method}`);
        return next(request);
      }),
  });
