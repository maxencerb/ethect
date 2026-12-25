import { type Effect, Layer, ManagedRuntime } from "effect";
import { SignOnly, Wallets } from "@ethect/core";

/**
 * The wallets that are installed, and the one that is connected: a cookie finds it at the next visit.
 * The page only signs and reads no chain, so it needs no node.
 */
const App = SignOnly.page({ wallets: Wallets.browser });
export type Services = Layer.Success<typeof App>;

const runtime = ManagedRuntime.make(App);

/** Runs an effect that handles its failures: from a click, or for the life of the page. */
export const run = <A>(effect: Effect.Effect<A, never, Services>) => runtime.runFork(effect);
