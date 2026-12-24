import { Effect, Fiber, Layer, ManagedRuntime, Stream } from "effect";
import { FetchHttpClient, HttpClient } from "effect/http";
import { useEffect, useMemo, useState } from "react";
import { Block, Transport } from "@ethect/core";
import { anvil, mainnet } from "@ethect/core/chains";
import { Bundler, Passkey, Paymaster } from "@ethect/core/erc4337";
import { USDC } from "./contracts.ts";
import { node } from "./node.ts";

// `vp dev` runs on a local chain, a build on mainnet. VITE_RPC_URL is your own node.
const here = import.meta.env.DEV ? anvil : mainnet;
export const chain = node(here, import.meta.env["VITE_RPC_URL"]);

/** The gas service, through the server of the app, which has its key: `server/gas.ts`. */
const service = node(here, `${location.origin}/api/gas`);

/** Who pays for the gas: the app, or the person with their USDC. */
export type Payer = "app" | "usdc";
export const paidBy = (payer: Payer) =>
  Paymaster.layer(service, { context: payer === "usdc" ? { token: USDC } : {} });

/** The page has all of these: it reads from a node, sends through a bundler, signs with passkeys. */
const App = Layer.mergeAll(Transport.layer(chain), Bundler.layer(service), Passkey.browser).pipe(
  Layer.provideMerge(FetchHttpClient.layer),
  // Until `Transport.http` sends no trace headers: most nodes refuse a page that sends them.
  Layer.provideMerge(Layer.succeed(HttpClient.TracerPropagationEnabled, false)),
);
export type Services = Layer.Success<typeof App>;

const runtime = ManagedRuntime.make(App);

/** Runs an effect that handles its failures: from a click, or for the life of the page. */
export const run = <A>(effect: Effect.Effect<A, never, Services>) => runtime.runFork(effect);

/** Runs an effect while a component is there. Give it the same effect until an input changes. */
export function useRun(effect: Effect.Effect<void, never, Services>) {
  useEffect(() => {
    const fiber = run(effect);
    return () => void run(Fiber.interrupt(fiber));
  }, [effect]);
}

/** What a read gave last, and whether the node answers now. */
export interface Live<A> {
  readonly value?: A;
  readonly offline: boolean;
}

/** Reads at each block. Give it the same effect until an input changes: `useMemo`. */
export function useLive<A, E>(read: Effect.Effect<A, E, Services>): Live<A> {
  const [live, setLive] = useState<Live<A>>({ offline: false });
  useRun(
    useMemo(() => {
      const offline = Effect.sync(() => setLive((last) => ({ ...last, offline: true })));
      return Block.watch.pipe(
        // A page that slept finds every block it missed: the last one is enough.
        Stream.buffer({ capacity: 1, strategy: "sliding" }),
        Stream.mapEffect(() => read),
        Stream.runForEach((value) => Effect.sync(() => setLive({ value, offline: false }))),
        Effect.catch(() => Effect.andThen(offline, Effect.sleep("2 seconds"))),
        Effect.forever,
      );
    }, [read]),
  );
  return live;
}
