/** What a program is run with: transports, by chain. */
import { type Eip1193, Transport } from "@ethect/core";
import { base, mainnet } from "@ethect/core/chains";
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
