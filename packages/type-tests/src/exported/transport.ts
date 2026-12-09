/** What a program is run with: transports, by chain. */
import { type Chain, type Eip1193, Transport } from "@ethect/core";
import { base, mainnet } from "@ethect/core/chains";
import { Effect, Semaphore, Stream } from "effect";
import { flow } from "effect/Function";
import { read } from "./calls.js";

declare const provider: Eip1193.Provider;

export const http = Transport.http("https://rpc.example");
export const connected = mainnet.pipe(http);
export const one = Transport.layer(connected);
export const publicNode = Transport.layer(base);
export const chains = Transport.chains([
  connected,
  base.pipe(Transport.webSocket("wss://base.example")),
]);
export const onBase = read.pipe(Transport.on(base));
export const onMainnet = read.pipe(Transport.on(1));

// several transports as one: each is a connector, and so is what they make
export const either = Transport.fallback([http, Transport.webSocket("wss://rpc.example")], {
  when: Transport.isNodeFailure,
  cooldown: "10 seconds",
});
export const shared = Transport.weighted([
  [http, 3],
  [Transport.eip1193(provider), 1],
]);
export const routed = Transport.custom([either, shared], (request, [first, second]) =>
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
export const wrapped = mainnet.pipe(http, limited, logged);
export const wrappedLayer = Transport.layer(wrapped);
export const wrappedPublic = Transport.layer(base.pipe(Transport.measured));
export const wrappedMember = Transport.fallback([flow(http, limited), http]);
export const wrappedChains = Transport.chains([
  mainnet.pipe(http, Transport.measured),
  base.pipe(Transport.webSocket("wss://base.example"), placed),
]);
// what a program of its own writes around them
export const watching = <C extends Chain.Chain>(chain: C) => chain.pipe(placed, Transport.measured);
export const throttled = <R, Provided>(connector: Transport.Connector<R, Provided>) =>
  flow(connector, limited);
export const keeping = <S, R>(state: Effect.Effect<S, never, R>) =>
  Transport.wrap({ state, request: (request, next) => next(request) });
export const told = <S>(self: Transport.Self<S>) => self.state;
export const where = Effect.map(Transport.Where, ({ chain, transport }) => [chain.id, transport]);
export const needing = <R>(wrap: Transport.Wrap<R>) => Transport.layer(mainnet.pipe(http, wrap));
