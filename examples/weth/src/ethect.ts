import { type Effect, Layer, ManagedRuntime } from "effect";
import { FetchHttpClient, HttpClient } from "effect/http";
import { Connection, Signer, Transport, Wallets } from "@ethect/core";
import { anvil, mainnet } from "@ethect/core/chains";
import { node } from "./node.ts";

// `vp dev` runs on a local chain, a build on mainnet. VITE_RPC_URL is your own node.
export const chain = node(import.meta.env.DEV ? anvil : mainnet, import.meta.env["VITE_RPC_URL"]);

/** Reads from the node of the chain. */
const Network = Transport.layer(chain).pipe(
  Layer.provide(FetchHttpClient.layer),
  // Until `Transport.http` sends no trace headers: most nodes refuse a page that sends them.
  Layer.provide(Layer.succeed(HttpClient.TracerPropagationEnabled, false)),
);

/** The wallets that are installed, and the one that is connected. */
const Wallet = Connection.layer().pipe(Layer.provideMerge(Wallets.browser));

/** The page has all of these, and signs with the wallet that is connected. */
const App = Signer.connected().pipe(Layer.provideMerge(Wallet), Layer.provideMerge(Network));

const runtime = ManagedRuntime.make(App);

/** Runs an effect in the page. It has everything of `App`, and handles its own failures. */
export const run = <A>(effect: Effect.Effect<A, never, Layer.Success<typeof App>>) =>
  runtime.runFork(effect);
