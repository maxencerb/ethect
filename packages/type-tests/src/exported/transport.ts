/** What a program is run with: transports, by chain. */
import { type Chain, Eip1193, Transport } from "@ethect/core";
import { base, mainnet } from "@ethect/core/chains";
import { Effect, Semaphore, Stream } from "effect";
import { flow } from "effect/Function";
import { balance } from "./calls.js";

declare const provider: Eip1193.Provider;

// a wallet of a program's own, and what a program writes around it
export const own = Eip1193.make(() => Effect.succeed([]));
export const owned = <R>(answer: (method: string) => Effect.Effect<unknown, never, R>) =>
  Eip1193.make(answer);

export const http = Transport.http("https://rpc.example");
export const connected = mainnet.pipe(http);
export const one = Transport.layer(connected);
export const publicNode = Transport.layer(base.pipe(Transport.publicNode));
export const chains = Transport.chains([
  connected,
  base.pipe(Transport.webSocket("wss://base.example")),
]);
export const onBase = balance.pipe(Transport.on(base));
export const onMainnet = balance.pipe(Transport.on(1));

// several transports as one: each is a connector, and so is what they make
export const either = Transport.fallback([http, Transport.webSocket("wss://rpc.example")], {
  while: Transport.isNodeFailure,
  cooldown: "10 seconds",
});
export const shared = Transport.weighted([
  [http, 3],
  [Transport.eip1193(provider), 1],
]);
export const routed = Transport.routed([either, shared], (request, [first, second]) =>
  request.method === "eth_sendRawTransaction" ? second.request(request) : first.request(request),
);
export const merged = Transport.layer(mainnet.pipe(routed));
// what a program of its own writes around them: the types are named through the package
export const guarded = <R, Provided>(connector: Transport.Connector<R, Provided>) =>
  Transport.fallback([connector, http]);
export const given = <R, Provided>(connected: Transport.Connected<R, Provided>) =>
  Transport.layer(connected);
export const members = (request: Transport.Request, members: ReadonlyArray<Transport.Member>) =>
  members[0]!.request(request);

// a transport around another one: the wrap, what it gives, and what a program writes with it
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
export const wrapped = mainnet.pipe(http, limited, logged);
export const wrappedLayer = Transport.layer(wrapped);
export const wrappedPublic = Transport.layer(base.pipe(Transport.publicNode, Transport.measured));
export const wrappedMember = Transport.fallback([flow(http, limited), http]);
export const wrappedChains = Transport.chains([
  mainnet.pipe(http, Transport.measured),
  base.pipe(Transport.webSocket("wss://base.example"), placed),
]);
// a list kept in a variable, and mapped: each chain keeps what its transport needs
export const list = [
  mainnet.pipe(Transport.publicNode),
  base.pipe(Transport.webSocket("wss://base.example")),
];
export const listed = Transport.chains(list);
export const listedMeasured = Transport.chains(list.map(Transport.measured));
// what a program of its own writes around them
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
export const needing = <R>(wrap: Transport.Wrap<R>) => Transport.layer(mainnet.pipe(http, wrap));
