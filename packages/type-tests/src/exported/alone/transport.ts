/**
 * Transports alone: the modules `Transport` and `Chain` by their own paths, and never
 * `@ethect/core`. The class of a chain it has no node for, and the errors of a node, are
 * declared in files of the package it cannot import. So are the types of a chain with its
 * transport, and of what several transports give as one.
 */
import * as Chain from "@ethect/core/Chain";
import * as Err from "@ethect/core/Err";
import * as Transport from "@ethect/core/Transport";
import { Config, Effect, Layer, Schedule, Schema, Semaphore, Stream } from "effect";
import { flow } from "effect/Function";

export const mainnet = Chain.make({
  id: 1,
  name: "Ethereum",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpc: { http: [] },
});
export const connected = mainnet.pipe(Transport.http("https://mainnet.example"));
export const chains = Transport.chains([connected]);
export const one = Transport.layer(connected);
// the node somebody else runs, and one whose URL is read where the program runs
export const publicNode = Transport.layer(mainnet.pipe(Transport.publicNode));
export const configured = Transport.layer(
  mainnet.pipe(Transport.httpConfig(Config.Redacted("RPC_URL"))),
);
export const configuredSocket = mainnet.pipe(
  Transport.webSocketConfig(Config.Redacted("RPC_WS_URL")),
);
// the node of one chain of the list, for a layer that takes a transport
export const ofOne = Transport.fromChains(connected);
export const ofOneGiven = Layer.provide(Transport.fromChains(1), chains);
export const ofAny = (chain: Chain.Chain | number) => Transport.fromChains(chain);
export const either = Transport.fallback([
  Transport.http("https://mainnet.example"),
  Transport.webSocket("wss://mainnet.example"),
]);
export const shared = Transport.weighted([
  [Transport.http("https://mainnet.example"), 3],
  [either, 1],
]);
export const routed = Transport.routed([either, shared], (request, [first, second]) =>
  request.method === "eth_sendRawTransaction" ? second.request(request) : first.request(request),
);
export const merged = Transport.layer(mainnet.pipe(routed));
export const wrap = <R, Provided>(connector: Transport.Connector<R, Provided>) =>
  Transport.fallback([connector, Transport.http("https://mainnet.example")]);
// a transport around another one
export const logged = Transport.wrap({
  request: (request, next, { chain, transport }) =>
    next(request).pipe(
      Effect.tap(() => Effect.log(`${chain.name} ${transport} ${request.method}`)),
    ),
});
export const limited = Transport.wrap({
  init: () => Semaphore.make(8),
  request: (request, next, { model: permits }) => permits.withPermits(1)(next(request)),
});
export const placed = Transport.wrapSubscriptions({
  init: ({ chain, transport }) =>
    Effect.as(Effect.forkScoped(Effect.never), `${chain.name} ${transport}`),
  subscribe: (params, next, { model: place }) =>
    next(params).pipe(Stream.tap((opened) => Effect.log(`${place} ${opened.id}`))),
});
export const measured = Transport.measured;
export const measuredSubscriptions = Transport.measuredSubscriptions;
export const metrics = Transport.metrics;
export const wrapped = mainnet.pipe(Transport.http("https://mainnet.example"), limited, logged);
export const wrappedLayer = Transport.layer(wrapped);
export const wrappedPublic = Transport.layer(
  mainnet.pipe(Transport.publicNode, Transport.measured),
);
export const wrappedMember = Transport.fallback([
  flow(Transport.http("https://mainnet.example"), limited),
  either,
]);
// a list kept in a variable, and mapped: each chain keeps what its transport needs
export const list = [
  mainnet.pipe(Transport.publicNode),
  mainnet.pipe(Transport.webSocket("wss://mainnet.example")),
];
export const listed = Transport.chains(list);
export const listedMeasured = Transport.chains(list.map(Transport.measured));
export const watching = <C extends Transport.Connected<any, any>>(chain: C) =>
  chain.pipe(placed, Transport.measured);
export const watchingPushed = <C extends Transport.Connected<any, any>>(chain: C) =>
  placed(Transport.measuredSubscriptions(chain));
export const throttled = <R, Provided>(connector: Transport.Connector<R, Provided>) =>
  flow(connector, limited);
export const keeping = <Model, R>(init: () => Effect.Effect<Model, never, R>) =>
  Transport.wrap({ init, request: (request, next) => next(request) });
export const keepingPushed = <Model, R>(init: () => Effect.Effect<Model, never, R>) =>
  Transport.wrapSubscriptions({ init, subscribe: (params, next) => next(params) });
export const told = <Model>(self: Transport.Self<Model>) => self.model;
export const reached = (chain: Chain.Chain) => chain.rpc.http;
export const listing = <const Entries extends ReadonlyArray<Transport.Connected<any, any>>>(
  entries: Entries,
) => Transport.chains(entries);
export const needing = <R>(around: Transport.Wrap<R>) =>
  Transport.layer(mainnet.pipe(Transport.http("https://mainnet.example"), around));
// how a request that fails is sent again, and how long a node has
export const Stubborn = Layer.succeed(Transport.Retries, { schedule: Schedule.recurs(8) });
export const settings = Effect.all([Transport.Retries, Transport.Timeout]);
export const patiently = <A, E, R>(
  self: Effect.Effect<A, E, R>,
  { while: isWorthIt = Transport.isTransient, ...rest }: Transport.Retries = {},
) => self.pipe(Effect.provideService(Transport.Retries, { while: isWorthIt, ...rest }));
export const Unknown = Schema.Union([Err.schema(Transport.UnknownChain)]);
export const orUnknown = <const S extends Schema.Top>(schema: S) =>
  Schema.Union([schema, Err.schema(Transport.UnknownChain)]);
export const Failure = Schema.Union([Transport.Error, Err.schema(Transport.UnknownChain)]);
export const orFailure = <const S extends Schema.Top>(schema: S) =>
  Schema.Union([schema, Transport.Error]);
export const encodeFailure = Schema.encodeUnknownSync(Transport.Error);
