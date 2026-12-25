import { type Effect, Layer, ManagedRuntime } from "effect";
import { FetchHttpClient } from "effect/http";
import { Transport } from "@ethect/core";
import { anvil, mainnet } from "@ethect/core/chains";
import { Bundler, Passkey, Paymaster } from "@ethect/core/erc4337";
import { USDC } from "./contracts.ts";

// `vp dev` runs on a local chain, a build on mainnet. VITE_RPC_URL is your own node: when it says
// nothing for ten seconds, it does not answer.
const url = import.meta.env["VITE_RPC_URL"];
const here = import.meta.env.DEV ? anvil : mainnet;
export const chain = here.pipe(
  url ? Transport.http(url, { timeout: "10 seconds" }) : Transport.publicNode,
);

/** The gas service, through the server of the app, which has its key: `server/gas.ts`. */
const service = here.pipe(Transport.http(`${location.origin}/api/gas`, { timeout: "10 seconds" }));

/** Who pays for the gas: the app, or the person with their USDC. */
export type Payer = "app" | "usdc";
export const paidBy = (payer: Payer) =>
  Paymaster.layer(service, { context: payer === "usdc" ? { token: USDC } : {} }).pipe(
    Layer.provide(FetchHttpClient.layer),
  );

/** The page has all of these: it reads from a node, sends through a bundler, signs with passkeys. */
const App = Layer.mergeAll(Transport.layer(chain), Bundler.layer(service), Passkey.browser).pipe(
  Layer.provide(FetchHttpClient.layer),
);
export type Services = Layer.Success<typeof App>;

const runtime = ManagedRuntime.make(App);

/** Runs an effect that handles its failures: from a click, or for the life of the page. */
export const run = <A>(effect: Effect.Effect<A, never, Services>) => runtime.runFork(effect);
