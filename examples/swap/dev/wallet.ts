import { Effect, Layer, Schema, Scope } from "effect";
import { FetchHttpClient, HttpClient } from "effect/http";
import { Transport } from "@ethect/core";
import { anvil } from "@ethect/core/chains";
import { Eth } from "@ethect/core/rpc";
import { TestWallet } from "@ethect/core/testing";
import { Local } from "../src/config.ts";

/**
 * A wallet for the local chain, announced to the page as an installed one is. It holds the first
 * account of the node, asks with `window.confirm`, and batches with `?batch` in the address.
 */
const { url } = Schema.decodeUnknownSync(Local)(import.meta.env.VITE_LOCAL);
const search = new URLSearchParams(location.search);

const asks: Record<string, string> = {
  eth_requestAccounts: "Connect to this page?",
  eth_sendTransaction: "Send this transaction?",
  eth_signTypedData_v4: "Sign this message? It costs nothing.",
  wallet_sendCalls: "Send these calls as one transaction?",
};

const { provider } = await Effect.gen(function* () {
  const [account] = yield* Eth.accounts();
  return yield* TestWallet.make({
    accounts: [account!],
    atomic: search.has("batch") ? "supported" : "none",
    approve: ({ method }) => window.confirm(asks[method] ?? method),
  });
}).pipe(
  Effect.provide(
    Transport.layer(anvil.pipe(Transport.http(url))).pipe(Layer.provide(FetchHttpClient.layer)),
  ),
  Effect.provideService(HttpClient.TracerPropagationEnabled, false),
  Effect.provideService(Scope.Scope, Scope.makeUnsafe()),
  Effect.runPromise,
);

const info = {
  uuid: crypto.randomUUID(),
  name: "Local wallet",
  icon: "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1 1'><circle cx='.5' cy='.5' r='.5' fill='orange'/></svg>",
  rdns: "com.example.local",
};
const announce = () =>
  window.dispatchEvent(
    new CustomEvent("eip6963:announceProvider", { detail: Object.freeze({ info, provider }) }),
  );
window.addEventListener("eip6963:requestProvider", announce);
announce();
