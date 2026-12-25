import { type Effect, Layer, ManagedRuntime } from "effect";
import { Connection, SignOnly, Wallets } from "@ethect/core";

// The app, read from the bottom up. It reads no chain: it needs no node.
const App = SignOnly.connected().pipe(
  // 3. signs with the connected wallet
  Layer.provideMerge(Connection.remembered()), // 2. the wallet of the last visit, from a cookie
  Layer.provideMerge(Wallets.browser), // 1. which wallets are installed
);
export type Services = Layer.Success<typeof App>;

const runtime = ManagedRuntime.make(App);

/** Runs an effect that handles its failures: from a click, or for the life of the page. */
export const run = <A>(effect: Effect.Effect<A, never, Services>) => runtime.runFork(effect);
