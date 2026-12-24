import { type Effect, Layer, ManagedRuntime } from "effect";
import { FetchHttpClient } from "effect/http";
import { Connection, Signer, Transport, Wallets } from "@ethect/core";
import { anvil, mainnet } from "@ethect/core/chains";

// `vp dev` runs on a local chain, a build on mainnet. VITE_RPC_URL is your own node: when it says
// nothing for ten seconds, it does not answer.
const url = import.meta.env["VITE_RPC_URL"];
const network = import.meta.env.DEV ? anvil : mainnet;
export const chain = url ? network.pipe(Transport.http(url, { timeout: "10 seconds" })) : network;

const Network = Transport.layer(chain).pipe(Layer.provide(FetchHttpClient.layer));

/** The wallets that are installed, and the one of the last visit: a cookie remembers it. */
const Wallet = Connection.remembered().pipe(Layer.provideMerge(Wallets.browser));

/** The page has all of these, and signs with the wallet that is connected. */
const App = Signer.connected().pipe(Layer.provideMerge(Wallet), Layer.provideMerge(Network));
export type Services = Layer.Success<typeof App>;

const runtime = ManagedRuntime.make(App);

/** Runs an effect that handles its failures: from a click, or for the life of the page. */
export const run = <A>(effect: Effect.Effect<A, never, Services>) => runtime.runFork(effect);

/** What the page shows before the wallets answer: the connection of the last visit. */
export const firstConnection: Connection.State = Connection.fromCookie(document.cookie);
