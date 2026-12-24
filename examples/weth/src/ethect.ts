import { type Effect, Layer, ManagedRuntime } from "effect";
import { FetchHttpClient, HttpClient } from "effect/http";
import { Connection, Signer, Transport, Wallets } from "@ethect/core";
import { chain } from "./chain.ts";

// The app, read from the bottom up.
const App = Signer.connected().pipe(
  // 4. signs with the connected wallet
  Layer.provideMerge(Connection.layer()), // 3. which wallet is connected
  Layer.provideMerge(Wallets.browser), // 2. which wallets are installed
  Layer.provideMerge(Transport.layer(chain)), // 1. the node it reads from
  Layer.provide(FetchHttpClient.layer),
  // Until `Transport.http` sends no trace headers: most nodes refuse a page that sends them.
  Layer.provide(Layer.succeed(HttpClient.TracerPropagationEnabled, false)),
);

const runtime = ManagedRuntime.make(App);

/** Runs an effect in the page. It has everything of `App`, and handles its own failures. */
export const run = <A>(effect: Effect.Effect<A, never, Layer.Success<typeof App>>) =>
  runtime.runFork(effect);
