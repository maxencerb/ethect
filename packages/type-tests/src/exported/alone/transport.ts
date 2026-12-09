/**
 * Transports alone: the modules `Transport` and `Chain` by their own paths, and never
 * `@ethect/core`. The class of a chain it has no node for, and the errors of a node, are
 * declared in files of the package it cannot import. So are the types of a chain with its
 * transport, and of what several transports give as one.
 */
import * as Chain from "@ethect/core/Chain";
import * as Transport from "@ethect/core/Transport";
import { Effect, Schema, Semaphore, Stream } from "effect";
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
export const either = Transport.fallback([
  Transport.http("https://mainnet.example"),
  Transport.webSocket("wss://mainnet.example"),
]);
export const shared = Transport.weighted([
  [Transport.http("https://mainnet.example"), 3],
  [either, 1],
]);
export const routed = Transport.custom([either, shared], (request, [first, second]) =>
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
  state: Semaphore.make(8),
  request: (request, next, { state: permits }) => permits.withPermits(1)(next(request)),
});
export const placed = Transport.wrap({
  state: Effect.gen(function* () {
    const { chain, transport } = yield* Transport.Where;
    yield* Effect.forkScoped(Effect.never);
    return `${chain.name} ${transport}`;
  }),
  subscribe: (params, next, { state: place }) =>
    next(params).pipe(Stream.tap((opened) => Effect.log(`${place} ${opened.id}`))),
});
export const measured = Transport.measured;
export const metrics = Transport.metrics;
export const wrapped = mainnet.pipe(Transport.http("https://mainnet.example"), limited, logged);
export const wrappedLayer = Transport.layer(wrapped);
export const wrappedPublic = Transport.layer(mainnet.pipe(Transport.measured));
export const wrappedMember = Transport.fallback([
  flow(Transport.http("https://mainnet.example"), limited),
  either,
]);
export const watching = <C extends Chain.Chain>(chain: C) => chain.pipe(placed, Transport.measured);
export const throttled = <R, Provided>(connector: Transport.Connector<R, Provided>) =>
  flow(connector, limited);
export const keeping = <S, R>(state: Effect.Effect<S, never, R>) =>
  Transport.wrap({ state, request: (request, next) => next(request) });
export const told = <S>(self: Transport.Self<S>) => self.state;
export const where = Effect.map(Transport.Where, ({ chain, transport }) => [chain.id, transport]);
export const needing = <R>(around: Transport.Wrap<R>) =>
  Transport.layer(mainnet.pipe(Transport.http("https://mainnet.example"), around));
export const Unknown = Schema.Union([Transport.UnknownChain]);
export const orUnknown = <const S extends Schema.Top>(schema: S) =>
  Schema.Union([schema, Transport.UnknownChain]);
export const Failure = Schema.Union([Transport.Error, Transport.UnknownChain]);
export const orFailure = <const S extends Schema.Top>(schema: S) =>
  Schema.Union([schema, Transport.Error]);
export const encodeFailure = Schema.encodeUnknownSync(Transport.Error);
