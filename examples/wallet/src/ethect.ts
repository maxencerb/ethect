import { Effect, Fiber, Layer, ManagedRuntime, type Redacted, Stream } from "effect";
import { FetchHttpClient } from "effect/http";
import { Socket } from "effect/socket";
import { useEffect, useState } from "react";
import { type Chain, Signer, Transport, Wallets } from "@ethect/core";
import { anvil, base, mainnet } from "@ethect/core/chains";
import { Relay } from "@ethect/walletconnect/relay";
import { Wallet } from "@ethect/walletconnect/wallet";
import { nonces } from "./nonces.ts";

const { DEV, VITE_RPC_URL, VITE_BASE_RPC_URL, VITE_RELAY_URL, VITE_REOWN_PROJECT_ID } = import.meta
  .env as { readonly DEV: boolean } & Record<string, string | undefined>;

const on = (chain: Chain.Chain, url?: string) => (url ? chain.pipe(Transport.http(url)) : chain);

/** The chains of the wallet. `vp dev` has a local one. */
export const chains = DEV
  ? [on(anvil, VITE_RPC_URL)]
  : [on(mainnet, VITE_RPC_URL), on(base, VITE_BASE_RPC_URL)];

/** What an app shows of this wallet. */
const metadata = {
  name: "Example wallet",
  description: "A wallet to learn from",
  url: location.origin,
  icons: [],
};

/** What apps reach the wallet through: a relay on this machine, or the one all apps are on. */
const Apps = DEV
  ? Wallet.onRelay({ metadata }).pipe(
      Layer.provide(
        Relay.acrossTabs(
          Relay.webSocket({
            url: VITE_RELAY_URL ?? "ws://localhost:8787",
            // Until `Wallet.pair` says that the relay is away: after 10 seconds it blames the link.
            requestTimeout: "5 seconds",
          }),
        ),
      ),
    )
  : Wallet.layer({ metadata, projectId: VITE_REOWN_PROJECT_ID ?? "" });

/** The wallet, once its key is known. */
const layer = (key: Redacted.Redacted<string>) =>
  Layer.mergeAll(Apps, Signer.privateKey(key, { nonces }), Transport.chains(chains)).pipe(
    Layer.provide([
      Wallets.storage, // where the sessions are, and what was asked and is not answered
      Socket.layerWebSocketConstructorGlobal,
      FetchHttpClient.layer,
    ]),
  );
export type Services = Layer.Success<ReturnType<typeof layer>>;

export const start = (key: Redacted.Redacted<string>) => {
  const runtime = ManagedRuntime.make(layer(key));
  /** Runs an effect that handles its failures: from a click, or for the life of the page. */
  return <A>(effect: Effect.Effect<A, never, Services>) => runtime.runFork(effect);
};
export type Run = ReturnType<typeof start>;

/** The latest value of a stream, as React state. Give it the same stream each time. */
export function useStream<A>(run: Run, stream: Stream.Stream<A, never, Services>, initial: A): A {
  const [value, setValue] = useState(initial);
  useEffect(() => {
    const fiber = run(Stream.runForEach(stream, (next) => Effect.sync(() => setValue(next))));
    return () => void run(Fiber.interrupt(fiber));
  }, [run, stream]);
  return value;
}
