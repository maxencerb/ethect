/** Each transport provides what it can do and asks for its platform piece; errors are values. */
import {
  type Eip1193,
  type Hex,
  type RpcError,
  Transport,
  type TransportError,
} from "@ethect/core";
import type { Layer } from "effect";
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

expectType<Same<typeof http, Layer.Layer<Transport.Transport, never, HttpClient.HttpClient>>>();
expectType<Same<typeof batched, typeof http>>();
expectType<Same<typeof webSocket, Layer.Layer<Pushing, never, Socket.WebSocketConstructor>>>();
expectType<Same<typeof ipc, Layer.Layer<Pushing, never, Socket.Socket>>>();
expectType<Same<typeof wallet, Layer.Layer<Pushing>>>();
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
