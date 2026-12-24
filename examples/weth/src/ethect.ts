import { type Effect, Layer, ManagedRuntime } from "effect";
import { FetchHttpClient, HttpClient } from "effect/http";
import { Connection, Signer, Transport, Wallets } from "@ethect/core";
import { chain } from "./chain.ts";

/** A node that takes more than ten seconds is a node that does not answer. */
const fetchInTime: typeof fetch = (input, init) => {
  const signals = [AbortSignal.timeout(10_000), ...(init?.signal ? [init.signal] : [])];
  return fetch(input, { ...init, signal: AbortSignal.any(signals) });
};

// The app, read from the bottom up.
const App = Signer.connected().pipe(
  // 4. signs with the connected wallet
  Layer.provideMerge(Connection.layer()), // 3. which wallet is connected
  Layer.provideMerge(Wallets.browser), // 2. which wallets are installed
  Layer.provideMerge(Transport.layer(chain)), // 1. the node it reads from
  Layer.provide(FetchHttpClient.layer),
  Layer.provide(Layer.succeed(FetchHttpClient.Fetch, fetchInTime)),
  // Most nodes refuse a page that sends them a `traceparent` header.
  Layer.provide(Layer.succeed(HttpClient.TracerPropagationEnabled, false)),
);

const runtime = ManagedRuntime.make(App);

/** Runs an effect in the page. It has everything of `App`, and handles its own failures. */
export const run = <A>(effect: Effect.Effect<A, never, Layer.Success<typeof App>>) =>
  runtime.runFork(effect);
