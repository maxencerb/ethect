import { type Effect, Layer, ManagedRuntime } from "effect";
import { FetchHttpClient } from "effect/http";
import { type Chain, Connection, Signer, Transport, Wallets } from "@ethect/core";
import { ethereum, l2 } from "./chains.ts";

/** A chain at your node, or at its public one: ten seconds of silence are no answer. */
const at = (chain: Chain.Chain, url: string | undefined) =>
  chain.pipe(Transport.http(url || chain.rpc.http[0]!, { timeout: "10 seconds" }));

// A bridge is between two chains, each with its node.
const Network = Transport.chains([
  at(ethereum, import.meta.env["VITE_ETHEREUM_RPC_URL"]),
  at(l2, import.meta.env["VITE_L2_RPC_URL"]),
]).pipe(Layer.provide(FetchHttpClient.layer));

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
