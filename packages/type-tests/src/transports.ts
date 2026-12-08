/** Each transport provides what it can do and asks for its platform piece; errors are values. */
import { Eip1193, type Hex, type RpcError, Transport, type TransportError } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";
import type { Effect, Layer } from "effect";
import type { HttpClient } from "effect/http";
import type { Socket } from "effect/socket";
import { expectType, type Same } from "./assert.js";

type Pushing = Transport.Transport | Transport.Subscriptions;

const http = Transport.http("http://localhost:8545");
const batched = Transport.http("http://localhost:8545", { batch: { maxSize: 10 } });
const webSocket = Transport.webSocket("ws://localhost:8545");
const ipc = Transport.ipc();
declare const provider: Eip1193.Provider;
const wallet = Transport.eip1193(provider);

// each is the way to reach a node, for the chain it is piped into
expectType<Same<typeof http, Transport.Connector<HttpClient.HttpClient>>>();
expectType<Same<typeof batched, typeof http>>();
expectType<Same<typeof webSocket, Transport.Connector<Socket.WebSocketConstructor, Pushing>>>();
expectType<Same<typeof ipc, Transport.Connector<Socket.Socket, Pushing>>>();
expectType<Same<typeof wallet, Transport.Connector<never, Pushing>>>();
// a wallet is on the chain its user chose: its provider alone is a layer
expectType<Same<ReturnType<typeof Eip1193.layer>, Layer.Layer<Pushing>>>();

// with its chain, each gives a layer of what it can do, which asks for its platform piece
type Of<Provided, R = never> = Layer.Layer<Provided, Transport.UnknownChain, R>;
const over = {
  http: Transport.layer(mainnet.pipe(http)),
  webSocket: Transport.layer(mainnet.pipe(webSocket)),
  ipc: Transport.layer(mainnet.pipe(ipc)),
  wallet: Transport.layer(mainnet.pipe(wallet)),
};
expectType<Same<typeof over.http, Of<Transport.Transport, HttpClient.HttpClient>>>();
expectType<Same<typeof over.webSocket, Of<Pushing, Socket.WebSocketConstructor>>>();
expectType<Same<typeof over.ipc, Of<Pushing, Socket.Socket>>>();
expectType<Same<typeof over.wallet, Of<Pushing>>>();

// a transport of your own, for a chain
declare const mine: Layer.Layer<Transport.Transport, never, "Mine">;
declare const pushing: Layer.Layer<Pushing>;
declare const failing: Layer.Layer<Transport.Transport, "no node">;
expectType<Same<ReturnType<typeof Transport.fromLayer<"Mine">>, Transport.Connector<"Mine">>>();
const own = Transport.fromLayer(mine);
expectType<Same<typeof own, Transport.Connector<"Mine">>>();
expectType<Same<ReturnType<typeof own>, Transport.Connected<"Mine">>>();
// @ts-expect-error a transport that can fail to be built is none: its failure is handled first
Transport.fromLayer(failing);

// --- several transports as one ----------------------------------------------------------------
// what the members need is needed, and it pushes when one of them does
const either = Transport.fallback([http, webSocket]);
expectType<
  Same<
    typeof either,
    Transport.Connector<HttpClient.HttpClient | Socket.WebSocketConstructor, Pushing>
  >
>();
const calls = Transport.fallback([http, batched], { cooldown: "10 seconds" });
expectType<Same<typeof calls, typeof http>>();
Transport.fallback([http, own], { when: (error) => error._tag === "TransportError" });
Transport.fallback([http, own], { when: Transport.isNodeFailure, cooldown: 0 });
expectType<
  Same<Parameters<Transport.When>[0], RpcError.RpcError | TransportError.TransportError>
>();
// @ts-expect-error a member is a transport for a chain to come, and no layer
Transport.fallback([http, pushing]);

const shared = Transport.weighted([
  [http, 3],
  [own, 1],
]);
expectType<Same<typeof shared, Transport.Connector<HttpClient.HttpClient | "Mine">>>();
// @ts-expect-error each member comes with its weight
Transport.weighted([http, own]);

const routed = Transport.custom([http, webSocket, wallet], (request, members) => {
  // the request as it goes, and one member for each transport of the list
  expectType<Same<typeof request, Transport.Request>>();
  expectType<
    Same<typeof members, readonly [Transport.Member, Transport.Member, Transport.Member]>
  >();
  const [node, live] = members;
  return request.method === "eth_getLogs" ? node.request(request) : live.request(request);
});
expectType<
  Same<
    typeof routed,
    Transport.Connector<HttpClient.HttpClient | Socket.WebSocketConstructor, Pushing>
  >
>();
expectType<
  Same<
    Transport.Member["request"],
    (request: Transport.Request) => Effect.Effect<unknown, Transport.Error>
  >
>();
// one in another, and all of it for a chain
const nested = Transport.fallback([shared, routed]);
expectType<
  Same<
    typeof nested,
    Transport.Connector<HttpClient.HttpClient | "Mine" | Socket.WebSocketConstructor, Pushing>
  >
>();
expectType<
  Same<
    ReturnType<typeof Transport.layer<ReturnType<typeof nested>>>,
    Of<Pushing, HttpClient.HttpClient | "Mine" | Socket.WebSocketConstructor>
  >
>();
expectType<
  Same<ReturnType<typeof Transport.subscriptionsOver>, Transport.Subscriptions["Service"]>
>();

// an error is told apart by its reason, and a revert carries its data
declare const error: RpcError.RpcError;
if (error.reason._tag === "ExecutionReverted") {
  expectType<Same<typeof error.reason.data, Hex.Hex | undefined>>();
}
expectType<
  Same<
    Extract<RpcError.Reason["_tag"], "ExecutionReverted" | "UserRejectedRequest" | "Unknown">,
    "ExecutionReverted" | "UserRejectedRequest" | "Unknown"
  >
>();
declare const failure: TransportError.TransportError;
if (failure.reason._tag === "HttpStatus") {
  expectType<Same<typeof failure.reason.status, number>>();
}
