import { type Effect, Layer, ManagedRuntime } from "effect";
import { FetchHttpClient } from "effect/http";
import { Connection, Transport, Wallets } from "@ethect/core";
import { anvil, mainnet } from "@ethect/core/chains";

// `vp dev` runs on a local chain, a build on mainnet. VITE_RPC_URL is your own node: when it says
// nothing for ten seconds, it does not answer.
const url = import.meta.env["VITE_RPC_URL"];
const network = import.meta.env.DEV ? anvil : mainnet;
export const chain = network.pipe(
  url ? Transport.http(url, { timeout: "10 seconds" }) : Transport.publicNode,
);

const Network = Transport.layer(chain).pipe(Layer.provide(FetchHttpClient.layer));

/**
 * The wallets that are installed, and the signer of the one that is connected. A cookie remembers it
 * for the next visit.
 */
const Wallet = Connection.page({ wallets: Wallets.browser });

/** The page has all of these. */
const App = Layer.merge(Wallet, Network);

const runtime = ManagedRuntime.make(App);

/** Runs an effect in the page. It has everything of `App`, and handles its own failures. */
export const run = <A>(effect: Effect.Effect<A, never, Layer.Success<typeof App>>) =>
  runtime.runFork(effect);
