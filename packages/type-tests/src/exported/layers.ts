/**
 * Who gives the reader: `Transport.layer`, `Transport.chains` and `Eip1193.layer` give the
 * transport and the reader that batches, `Transport.bare`, `Transport.bareChains` and
 * `Eip1193.bare` the transport alone, and
 * `Call.batching`, `Call.direct` and `Call.reader` a reader to put beside it. The examples of the
 * design "Calls as effects", in a program that emits its declarations.
 */
import { Call, Eip1193, type Hex, type Revert, Signer, Transport } from "@ethect/core";
import { base, mainnet } from "@ethect/core/chains";
import { Effect, Layer, type Redacted } from "effect";
import type { HttpClient } from "effect/http";
import { expectType, type Same } from "../assert.js";

declare const url: Redacted.Redacted<string>;
declare const key: Redacted.Redacted<string>;
declare const returned: Hex.Hex;
declare const ethereum: Eip1193.Provider;

// The transport, its chain as the one of a list, and the reader that batches: what most programs want.
export const App = Transport.layer(mainnet.pipe(Transport.http(url)));
export const Apps = Transport.chains([
  mainnet.pipe(Transport.http(url)),
  base.pipe(Transport.http()),
]);

// The transport alone, for a program that reads no contract.
export const Lean = Transport.bare(mainnet.pipe(Transport.http(url)));
export const Leans = Transport.bareChains([
  mainnet.pipe(Transport.http(url)),
  base.pipe(Transport.http()),
]);

// A wallet, on the chain its user chose: with the reader that batches, or alone.
export const Dapp = Eip1193.layer(ethereum);
export const DappLean = Eip1193.bare(ethereum);

// The transport, and the reader you choose.
export const Tuned = Layer.merge(Lean, Call.batching({ window: "10 millis", maxCalls: 200 }));
export const Direct = Layer.merge(Lean, Call.direct); // no multicall in the bundle

// The same reader, and offchain lookups followed: over the transport and its reader.
export const Offchain = Call.ccipRead({ hosts: ["prices.example.com"] }).pipe(
  Layer.provideMerge(App),
);
export const anyHost = Call.ccipRead();

export const Script = Layer.merge(Signer.privateKey(key), App);

// A reader of one's own: how a request reaches the node.
export const how: Call.How = { call: () => Effect.succeed(returned) };
export const Own = Call.reader(how);
export const Counted = Layer.merge(Lean, Own);

// --- each exported on its own: none of them is `any` -------------------------------
expectType<
  Same<
    typeof App,
    Layer.Layer<
      Transport.Transport | Transport.Chains | Call.Reader,
      Transport.UnknownChain,
      HttpClient.HttpClient
    >
  >
>();
expectType<
  Same<typeof Lean, Layer.Layer<Transport.Transport, Transport.UnknownChain, HttpClient.HttpClient>>
>();
expectType<
  Same<typeof Apps, Layer.Layer<Transport.Chains | Call.Reader, never, HttpClient.HttpClient>>
>();
expectType<Same<typeof Leans, Layer.Layer<Transport.Chains, never, HttpClient.HttpClient>>>();
expectType<Same<typeof Call.reader, (how: Call.How) => Layer.Layer<Call.Reader>>>();
expectType<Same<typeof Own, Layer.Layer<Call.Reader>>>();
expectType<Same<typeof Call.direct, Layer.Layer<Call.Reader>>>();
expectType<Same<ReturnType<typeof Call.batching>, Layer.Layer<Call.Reader>>>();
expectType<
  Same<
    typeof Offchain,
    Layer.Layer<
      Transport.Transport | Transport.Chains | Call.Reader,
      Transport.UnknownChain,
      HttpClient.HttpClient
    >
  >
>();
expectType<
  Same<typeof anyHost, Layer.Layer<Call.Reader, never, Call.Reader | HttpClient.HttpClient>>
>();
// why an offchain lookup has no answer, on the revert that asked for it
export const why = ({ cause }: Revert.Unknown) => cause;
expectType<Same<ReturnType<typeof why>, Transport.Error | undefined>>();
// @ts-expect-error a host is written as text
Call.ccipRead({ hosts: "prices.example.com" });
expectType<
  Same<
    typeof Direct,
    Layer.Layer<Transport.Transport | Call.Reader, Transport.UnknownChain, HttpClient.HttpClient>
  >
>();
expectType<
  Same<typeof Dapp, Layer.Layer<Transport.Transport | Transport.Subscriptions | Call.Reader>>
>();
expectType<Same<typeof DappLean, Layer.Layer<Transport.Transport | Transport.Subscriptions>>>();
