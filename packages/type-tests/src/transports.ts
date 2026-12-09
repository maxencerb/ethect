/** Each transport provides what it can do and asks for its platform piece; errors are values. */
import { Eip1193, type Hex, type RpcError, Transport, type TransportError } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";
import { Context, Effect, type Layer, Semaphore, Stream } from "effect";
import { flow } from "effect/Function";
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

// --- a transport around another one -----------------------------------------------------------
class Audit extends Context.Service<
  Audit,
  { readonly note: (line: string) => Effect.Effect<void> }
>()("type-tests/Audit") {}
class Budget extends Context.Service<Budget, { readonly permits: number }>()("type-tests/Budget") {}

// without a state, the state is `undefined`
const logged = Transport.wrap({
  request: (request, next, self) => {
    expectType<Same<typeof request, Transport.Request>>();
    expectType<
      Same<typeof next, (request: Transport.Request) => Effect.Effect<unknown, Transport.Error>>
    >();
    expectType<Same<typeof self, Transport.Self<undefined>>>();
    return next(request);
  },
});
expectType<Same<typeof logged, Transport.Wrap>>();
expectType<Same<typeof Transport.measured, Transport.Wrap>>();
// the state is typed into `request` and `subscribe`
const limited = Transport.wrap({
  state: Semaphore.make(8),
  request: (request, next, { state }) => {
    expectType<Same<typeof state, Semaphore.Semaphore>>();
    return state.withPermits(1)(next(request));
  },
  subscribe: (params, next, self) => {
    expectType<Same<typeof params, ReadonlyArray<unknown>>>();
    expectType<Same<typeof self, Transport.Self<Semaphore.Semaphore>>>();
    return next(params);
  },
});
expectType<Same<typeof limited, Transport.Wrap>>();
// The scope of the layer and `Where` are given to the state: the layer needs neither. What
// else the state needs, and what `request` and `subscribe` need, the layer needs.
const audited = Transport.wrap({
  state: Effect.gen(function* () {
    const { permits } = yield* Budget;
    yield* Effect.forkScoped(Effect.never);
    const { chain, transport } = yield* Transport.Where;
    return { permits, chain, transport };
  }),
  request: (request, next, { state }) =>
    Audit.use((audit) => audit.note(`${request.method} of ${state.permits}`)).pipe(
      Effect.andThen(next(request)),
    ),
});
expectType<Same<typeof audited, Transport.Wrap<Audit | Budget>>>();
const streamed = Transport.wrap({
  subscribe: (params, next) =>
    next(params).pipe(Stream.tap(() => Audit.use((audit) => audit.note("taken")))),
});
expectType<Same<typeof streamed, Transport.Wrap<Audit>>>();

const around = {
  http: Transport.layer(mainnet.pipe(http, audited)),
  // it pushes when its transport does, and only then
  webSocket: Transport.layer(mainnet.pipe(webSocket, streamed)),
  never: Transport.layer(mainnet.pipe(http, streamed)),
  // a chain that was given no transport is wrapped at its public URL
  public: Transport.layer(mainnet.pipe(logged)),
  // one after another, and around several transports as one
  both: Transport.layer(mainnet.pipe(Transport.fallback([http, webSocket]), limited, audited)),
  // as a member, it is composed with its transport
  member: Transport.fallback([flow(webSocket, audited), http]),
  // over the chains of a program, each is wrapped where it is written
  chains: Transport.chains([mainnet.pipe(logged), mainnet.pipe(webSocket, audited)]),
};
expectType<
  Same<typeof around.http, Of<Transport.Transport, HttpClient.HttpClient | Audit | Budget>>
>();
expectType<Same<typeof around.webSocket, Of<Pushing, Socket.WebSocketConstructor | Audit>>>();
expectType<Same<typeof around.never, Of<Transport.Transport, HttpClient.HttpClient | Audit>>>();
expectType<Same<typeof around.public, Of<Transport.Transport, HttpClient.HttpClient>>>();
expectType<
  Same<
    typeof around.both,
    Of<Pushing, HttpClient.HttpClient | Socket.WebSocketConstructor | Audit | Budget>
  >
>();
expectType<
  Same<
    typeof around.member,
    Transport.Connector<
      Socket.WebSocketConstructor | Audit | Budget | HttpClient.HttpClient,
      Pushing
    >
  >
>();
expectType<
  Same<
    typeof around.chains,
    Layer.Layer<
      Transport.Chains,
      never,
      HttpClient.HttpClient | Socket.WebSocketConstructor | Audit | Budget
    >
  >
>();
Transport.wrap({
  // @ts-expect-error a wrap answers, or fails as a node fails
  request: () => Effect.fail("lost"),
});
Transport.wrap({
  // @ts-expect-error the state is made, and cannot fail to be
  state: Effect.fail("no state"),
});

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
