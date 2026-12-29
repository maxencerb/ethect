import { type Effect, Layer, ManagedRuntime } from "effect";
import { FetchHttpClient } from "effect/http";
import { type Chain, Connection, Transport, Wallets } from "@ethect/core";
import { WalletUi } from "@ethect/ui";
import { ethereum, l2 } from "./chains.ts";

/** A chain at your node, or at the one that it names: ten seconds of silence are no answer. */
const at = (chain: Chain.Chain, url: string | undefined) =>
  chain.pipe(Transport.http(url || chain.rpc.http[0]!, { timeout: "10 seconds" }));

// A bridge is between two chains, each with its node. The button takes the wallet to either.
const Network = Transport.chains([
  at(ethereum, import.meta.env["VITE_ETHEREUM_RPC_URL"]),
  at(l2, import.meta.env["VITE_L2_RPC_URL"]),
]).pipe(Layer.provide(FetchHttpClient.layer));

/**
 * The button, the wallets that are installed, and the signer of the one that is connected. A cookie
 * remembers it for the next visit.
 */
const App = WalletUi.element().pipe(
  Layer.provideMerge(Connection.page({ wallets: Wallets.browser })),
  Layer.provideMerge(Network),
);
export type Services = Layer.Success<typeof App>;

const runtime = ManagedRuntime.make(App);

/** Runs an effect that handles its failures: from a click, or for the life of the page. */
export const run = <A>(effect: Effect.Effect<A, never, Services>) => runtime.runFork(effect);
