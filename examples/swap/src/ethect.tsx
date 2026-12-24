import { useEffect, useState } from "react";
import { Effect, Fiber, Layer, ManagedRuntime, Option, Schema, Stream } from "effect";
import { FetchHttpClient, HttpClient } from "effect/http";
import { Connection, Signer, Transport, Wallets } from "@ethect/core";
import { anvil, mainnet } from "@ethect/core/chains";
import { Local, uniswap } from "./config.ts";

// `vp run dev` starts a chain and says where it is. Without one, the app is on Ethereum.
const local = Option.getOrUndefined(Schema.decodeUnknownOption(Local)(import.meta.env.VITE_LOCAL));

export const chain = local ? anvil : mainnet;
export const deployment = local ? local.deployment : uniswap;

// Without a URL of yours, the public node of the chain is asked.
const url = local?.url ?? import.meta.env.VITE_RPC_URL;
const node = url ? chain.pipe(Transport.http(url)) : chain;

const App = Signer.connected().pipe(
  Layer.provideMerge(Connection.layer({ initial: Connection.fromCookie(document.cookie) })),
  Layer.provideMerge(Wallets.browser),
  Layer.provideMerge(Transport.layer(node)),
  Layer.provide(FetchHttpClient.layer),
  // A node answers a page only when it allows the headers it sends, and most allow no trace.
  Layer.provideMerge(Layer.succeed(HttpClient.TracerPropagationEnabled, false)),
);
export type Services = Layer.Success<typeof App>;

export const runtime = ManagedRuntime.make(App);

/** Runs an effect from an event handler. It never throws: a failure is in the `Exit`. */
export const run = <A, E>(effect: Effect.Effect<A, E, Services>) => runtime.runPromiseExit(effect);

/** Runs an effect while a component is there, and again when `deps` change. */
export const useRun = (effect: () => Effect.Effect<void, never, Services>, deps: unknown[]) =>
  useEffect(() => {
    const fiber = runtime.runFork(effect());
    return () => void runtime.runFork(Fiber.interrupt(fiber));
  }, deps);

/** The latest value of a stream, as React state. */
export const useStream = <A,>(stream: Stream.Stream<A, never, Services>, initial: A) => {
  const [value, setValue] = useState(initial);
  useRun(() => Stream.runForEach(stream, (next) => Effect.sync(() => setValue(next))), [stream]);
  return value;
};

// The connection is kept in a cookie, and the wallet is asked for it again, without a prompt.
runtime.runFork(
  Stream.runForEach(Connection.changes, (state) =>
    Effect.sync(() => {
      document.cookie = Connection.toCookie(state);
    }),
  ),
);
runtime.runFork(Connection.reconnect);
