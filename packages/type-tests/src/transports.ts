/** Each transport provides what it can do and asks for its platform piece; errors are values. */
import {
  type Call,
  type Chain,
  Eip1193,
  type Hex,
  type RpcError,
  Transport,
  type TransportError,
} from "@ethect/core";
import { mainnet } from "@ethect/core/chains";
import { Config, Context, Effect, Layer, Schedule, type Scope, Semaphore, Stream } from "effect";
import { flow } from "effect/Function";
import type { HttpClient } from "effect/http";
import type { Socket } from "effect/socket";
import { expectType, type Same } from "./assert.js";

type Pushing = Transport.Transport | Transport.Subscriptions;

const http = Transport.http("http://localhost:8545");
const batched = Transport.http("http://localhost:8545", { batch: { maxSize: 10 } });
const webSocket = Transport.webSocket("ws://localhost:8545");
expectType<
  Same<
    ReturnType<typeof Transport.webSocket>,
    Transport.Connector<Socket.WebSocketConstructor, Transport.Transport | Transport.Subscriptions>
  >
>();
Transport.webSocket(new URL("wss://node.example/ws"));
const ipc = Transport.ipc();
const httpConfig = Transport.httpConfig(Config.Redacted("RPC_URL"), {
  headers: { "x-api-key": "key" },
});
const webSocketConfig = Transport.webSocketConfig(Config.Redacted("RPC_URL"));
declare const provider: Eip1193.Provider;
const wallet = Transport.eip1193(provider);

// each is the way to reach a node, for the chain it is piped into, and asks for what it reaches
// it with: the client and the constructor are the ones of Effect, and a program gives them
expectType<Same<typeof http, Transport.Connector<HttpClient.HttpClient>>>();
expectType<Same<typeof batched, typeof http>>();
expectType<Same<typeof webSocket, Transport.Connector<Socket.WebSocketConstructor, Pushing>>>();
expectType<Same<typeof httpConfig, typeof http>>();
expectType<Same<typeof webSocketConfig, typeof webSocket>>();
// any `Config` of a URL is taken: one that is no secret, a second name, one made of a key
Transport.httpConfig(Config.URL("RPC_URL"));
Transport.httpConfig(Config.String("RPC_URL").pipe(Config.withDefault("https://rpc.example")));
Transport.httpConfig(
  Config.Redacted("RPC_URL").pipe(Config.orElse(() => Config.URL("RPC_BACKUP"))),
);
// @ts-expect-error a name is read with the `Config` that says whether it is a secret
Transport.httpConfig("RPC_URL");
// @ts-expect-error a number is no URL
Transport.webSocketConfig(Config.Port("PORT"));
// with no URL, it is the node that the chain names, and the same transport
const [ownHttp, ownWebSocket] = [Transport.http(), Transport.webSocket()];
expectType<Same<typeof ownHttp, typeof http>>();
expectType<Same<typeof ownWebSocket, typeof webSocket>>();
expectType<Same<typeof ipc, Transport.Connector<Socket.Socket, Pushing>>>();
expectType<Same<typeof wallet, Transport.Connector<never, Pushing>>>();
// a wallet is on the chain its user chose: its provider alone is a layer, with the reader, or
// bare without it
expectType<Same<ReturnType<typeof Eip1193.layer>, Layer.Layer<Pushing | Call.Reader>>>();
expectType<Same<ReturnType<typeof Eip1193.bare>, Layer.Layer<Pushing>>>();
// a provider of your own needs what its effects need, for as long as its scope is open
class Keys extends Context.Service<Keys, ReadonlyArray<Hex.Hex>>()("Keys") {}
const written = Eip1193.make((method, params) =>
  method === "eth_accounts" ? Keys : Effect.fail({ code: 4200, message: String(params) }),
);
expectType<
  Same<
    typeof written,
    Effect.Effect<
      {
        readonly provider: Eip1193.Provider;
        readonly emit: (event: string, payload: unknown) => void;
      },
      never,
      Keys | Scope.Scope
    >
  >
>();
Eip1193.make(() => Effect.fail({ code: 3, message: "execution reverted", data: "0x" }));
Eip1193.make(() => Effect.fail({} as RpcError.RpcError));
Eip1193.make(() => Effect.fail({} as TransportError.TransportError));
Eip1193.make((method) => Transport.Transport.use(({ request }) => request(method, [])));
// @ts-expect-error a wallet refuses with a code
Eip1193.make(() => Effect.fail({ message: "no" }));

// with its chain, each gives a layer of what it can do, of that chain as the one of a list, and of
// the reader. It asks for its platform piece
type Of<Provided, R = never> = Layer.Layer<
  Provided | Transport.Chains | Call.Reader,
  Transport.UnknownChain,
  R
>;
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
// what it can do alone, without the reader
const bare = Transport.bare(mainnet.pipe(webSocket));
expectType<
  Same<typeof bare, Layer.Layer<Pushing, Transport.UnknownChain, Socket.WebSocketConstructor>>
>();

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
Transport.fallback([http, own], { while: (error) => error._tag === "TransportError" });
Transport.fallback([http, own], { while: Transport.isNodeFailure, cooldown: 0 });

// `when` was the word for `while`: it is refused where a type of options lets any other field by
const no = () => false;
const once = { when: no, schedule: Schedule.recurs(1) };
const early = { when: no, cooldown: 0 };
// @ts-expect-error `Retries` has no `when`
Layer.succeed(Transport.Retries, once);
// @ts-expect-error nor around a program
Effect.void.pipe(Effect.provideService(Transport.Retries, once));
// @ts-expect-error nor as what an effect gives
Layer.effect(Transport.Retries)(Effect.succeed(once));
// @ts-expect-error `fallback` has none
Transport.fallback([http, own], early);
// @ts-expect-error nor has `weighted`
Transport.weighted([http, own], early);
expectType<
  Same<
    Parameters<typeof Transport.isNodeFailure>[0],
    RpcError.RpcError | TransportError.TransportError
  >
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

const routed = Transport.routed([http, webSocket, wallet], (request, members) => {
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
    Transport.Connector<HttpClient.HttpClient | Socket.WebSocketConstructor | "Mine", Pushing>
  >
>();
expectType<
  Same<
    ReturnType<typeof Transport.layer<ReturnType<typeof nested>>>,
    Of<Pushing, HttpClient.HttpClient | Socket.WebSocketConstructor | "Mine">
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

// without `init`, the model is `undefined`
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
expectType<Same<typeof Transport.measuredSubscriptions, Transport.Wrap>>();
// what `init` gives is the model of `request`
const limited = Transport.wrap({
  init: () => Semaphore.make(8),
  request: (request, next, { model }) => {
    expectType<Same<typeof model, Semaphore.Semaphore>>();
    return model.withPermits(1)(next(request));
  },
});
expectType<Same<typeof limited, Transport.Wrap>>();
// however `init` is written: as a call that takes a function, with its argument or without
Transport.wrap({
  init: () => Effect.map(Semaphore.make(8), (permits) => ({ permits })),
  request: (request, next, { model }) => {
    expectType<Same<typeof model, { permits: Semaphore.Semaphore }>>();
    return model.permits.withPermits(1)(next(request));
  },
});
Transport.wrap({
  init: ({ chain, transport }) => {
    expectType<Same<typeof chain, Chain.Chain>>();
    expectType<Same<typeof transport, string>>();
    return Effect.map(Semaphore.make(8), (permits) => ({ permits, at: chain.id }));
  },
  request: (request, next, { model }) => {
    expectType<Same<typeof model, { permits: Semaphore.Semaphore; at: number }>>();
    return model.permits.withPermits(1)(next(request));
  },
});
// The scope of the layer is given to `init`: the layer does not need it. What else `init`
// needs, and what `request` needs, the layer needs.
const audited = Transport.wrap({
  init: ({ chain, transport }) =>
    Effect.gen(function* () {
      const { permits } = yield* Budget;
      yield* Effect.forkScoped(Effect.never);
      return { permits, chain, transport };
    }),
  request: (request, next, { model }) =>
    Audit.use((audit) => audit.note(`${request.method} of ${model.permits}`)).pipe(
      Effect.andThen(next(request)),
    ),
});
expectType<Same<typeof audited, Transport.Wrap<Audit | Budget>>>();
// what a transport pushes has a wrap of its own, typed the same way
const streamed = Transport.wrapSubscriptions({
  init: () => Effect.map(Semaphore.make(8), (permits) => ({ permits })),
  subscribe: (params, next, self) => {
    expectType<Same<typeof params, ReadonlyArray<unknown>>>();
    expectType<
      Same<
        typeof next,
        (params: ReadonlyArray<unknown>) => Stream.Stream<Transport.Opened, Transport.Error>
      >
    >();
    expectType<Same<typeof self, Transport.Self<{ permits: Semaphore.Semaphore }>>>();
    return next(params).pipe(Stream.tap(() => Audit.use((audit) => audit.note("taken"))));
  },
});
expectType<Same<typeof streamed, Transport.Wrap<Audit>>>();

/** A member that is wrapped: a transport, then its wraps. */
const member = () => flow(webSocket, streamed, Transport.measured);

const around = {
  http: Transport.layer(mainnet.pipe(http, audited)),
  // it pushes when its transport does, and only then
  webSocket: Transport.layer(mainnet.pipe(webSocket, streamed)),
  never: Transport.layer(mainnet.pipe(http, streamed)),
  // the node that the chain names is one like another
  own: Transport.layer(mainnet.pipe(Transport.http(), logged)),
  // one after another, and around several transports as one
  both: Transport.layer(mainnet.pipe(Transport.fallback([http, webSocket]), limited, audited)),
  // as a member, it is composed with its transport
  member: Transport.fallback([flow(webSocket, audited), http]),
  // over the chains of a program, each is wrapped where it is written
  chains: Transport.chains([
    mainnet.pipe(Transport.http(), logged),
    mainnet.pipe(webSocket, audited),
  ]),
};
// @ts-expect-error a wrap is around the transport of a chain, and a chain alone has none
mainnet.pipe(logged);
expectType<
  Same<typeof around.http, Of<Transport.Transport, HttpClient.HttpClient | Audit | Budget>>
>();
expectType<Same<typeof around.webSocket, Of<Pushing, Socket.WebSocketConstructor | Audit>>>();
expectType<Same<typeof around.never, Of<Transport.Transport, HttpClient.HttpClient | Audit>>>();
expectType<Same<typeof around.own, Of<Transport.Transport, HttpClient.HttpClient>>>();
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
      HttpClient.HttpClient | Socket.WebSocketConstructor | Audit | Budget,
      Pushing
    >
  >
>();
expectType<
  Same<
    typeof around.chains,
    Layer.Layer<
      Transport.Chains | Call.Reader,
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
  // @ts-expect-error the model is made, and cannot fail to be
  init: () => Effect.fail("no model"),
  request: (request, next) => next(request),
});
Transport.wrapSubscriptions({
  // @ts-expect-error a subscription fails as a node fails
  subscribe: () => Stream.fail("lost"),
});
// a wrap is no connector: alone, it is no member of several transports as one
// @ts-expect-error `flow(http, logged)` is the member
Transport.fallback([http, logged]);
// @ts-expect-error nor a wrap of subscriptions
Transport.fallback([http, streamed]);
// @ts-expect-error nor one of the library
Transport.routed([http, Transport.measured], (request, members) => members[0].request(request));
Transport.weighted([
  [http, 3],
  // @ts-expect-error nor with a weight
  [Transport.measuredSubscriptions, 1],
]);
expectType<
  Same<
    ReturnType<typeof Transport.fallback<[typeof http, ReturnType<typeof member>]>>,
    Transport.Connector<HttpClient.HttpClient | Socket.WebSocketConstructor | Audit, Pushing>
  >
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
