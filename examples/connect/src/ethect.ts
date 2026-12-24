import { Effect, Fiber, Layer, ManagedRuntime, Stream } from "effect";
import { FetchHttpClient, HttpClient } from "effect/http";
import { Socket } from "effect/socket";
import { useEffect, useState } from "react";
import { Connection, Signer, Transport, Wallets } from "@ethect/core";
import { anvil, mainnet } from "@ethect/core/chains";
import { CoinbaseWallet } from "@ethect/core/coinbase";
import { SafeApp } from "@ethect/core/safe";
import { WalletConnect } from "@ethect/walletconnect";
import { Relay } from "@ethect/walletconnect/relay";
import { localKey } from "./localKey.ts";

const DEV = import.meta.env.DEV;

// `vp dev` runs on a local chain, a build on mainnet. VITE_RPC_URL is your own node.
const url = import.meta.env["VITE_RPC_URL"] as string | undefined;
const on = DEV ? anvil : mainnet;
export const chain = url ? on.pipe(Transport.http(url)) : on;

/** Reads from the node of the chain. */
const Network = Transport.layer(chain).pipe(
  Layer.provideMerge(FetchHttpClient.layer),
  // Until `Transport.http` sends no trace headers: most nodes refuse a page that sends them.
  Layer.provide(Layer.succeed(HttpClient.TracerPropagationEnabled, false)),
);

/** What Coinbase Wallet and a phone show of this page. */
const app = {
  metadata: {
    name: "Test dapp",
    description: "One page, every kind of wallet",
    url: location.origin,
    icons: [`${location.origin}/icon.svg`],
  },
  chains: [chain],
} as const;

/** The three wallets that are not extensions. `vp dev` has a stand-in for each: see `stand-ins`. */
const Remote = Layer.mergeAll(
  SafeApp.layer(DEV ? { origins: [`http://${location.host}`] } : {}),
  CoinbaseWallet.layer(DEV ? { ...app, url: `${location.origin}/stand-ins/popup.html` } : app),
  DEV
    ? WalletConnect.onRelay(app).pipe(
        Layer.provide(Relay.webSocket({ url: `ws://${location.host}/__stand-ins/relay` })),
      )
    : WalletConnect.layer({
        ...app,
        projectId: import.meta.env["VITE_REOWN_PROJECT_ID"] as string,
      }),
).pipe(Layer.provide([Wallets.storage, Socket.layerWebSocketConstructorGlobal]));

/** Every wallet, in the order the page lists them. */
const Every = Wallets.all(
  SafeApp.wallets, // the Safe around the page
  Wallets.browser, // the extensions, or the app the page is open in
  CoinbaseWallet.wallets.pipe(
    // a passkey, in a popup. Coinbase's extension has the same name
    Wallets.map((wallet) => ({ ...wallet, name: "Coinbase Wallet with a passkey" })),
  ),
  WalletConnect.wallets, // a phone
  DEV ? localKey() : Wallets.of([]), // an account of the local node
);

/** The page has all of these, and signs with the wallet that is connected, also after a reload. */
const App = Signer.connected().pipe(
  Layer.provideMerge(Connection.remembered()),
  Layer.provideMerge(Every),
  Layer.provideMerge(Remote),
  Layer.provideMerge(Network),
);
export type Services = Layer.Success<typeof App>;

const runtime = ManagedRuntime.make(App);

/** Runs an effect that handles its failures, from a click. */
export const run = <A>(effect: Effect.Effect<A, never, Services>) => runtime.runFork(effect);

/** The latest value of a stream, as React state. Give it the same stream each time. */
export function useStream<A>(stream: Stream.Stream<A, never, Services>, initial: A): A {
  const [value, setValue] = useState(initial);
  useEffect(() => {
    const fiber = run(Stream.runForEach(stream, (next) => Effect.sync(() => setValue(next))));
    return () => void run(Fiber.interrupt(fiber));
  }, [stream]);
  return value;
}
