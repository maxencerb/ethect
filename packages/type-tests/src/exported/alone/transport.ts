/**
 * Transports alone: the modules `Transport` and `Chain` by their own paths, and never
 * `@ethect/core`. The class of a chain it has no node for, and the errors of a node, are
 * declared in files of the package it cannot import. So are the types of a chain with its
 * transport, and of what several transports give as one.
 */
import * as Chain from "@ethect/core/Chain";
import * as Transport from "@ethect/core/Transport";
import { Schema } from "effect";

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
export const Unknown = Schema.Union([Transport.UnknownChain]);
export const orUnknown = <const S extends Schema.Top>(schema: S) =>
  Schema.Union([schema, Transport.UnknownChain]);
export const Failure = Schema.Union([Transport.Error, Transport.UnknownChain]);
export const orFailure = <const S extends Schema.Top>(schema: S) =>
  Schema.Union([schema, Transport.Error]);
export const encodeFailure = Schema.encodeUnknownSync(Transport.Error);
