import { Effect, Fiber, Layer, ManagedRuntime, Stream } from "effect";
import { FetchHttpClient } from "effect/http";
import { KeyValueStore } from "effect/persistence";
import { Socket } from "effect/socket";
import { useEffect, useState } from "react";
import { Connection, Signer, Transport, Wallets } from "@ethect/core";
import { anvil, mainnet } from "@ethect/core/chains";
import { CoinbaseWallet } from "@ethect/core/coinbase";
import { SafeApp } from "@ethect/core/safe";
import { WalletConnect } from "@ethect/walletconnect";
import { Relay } from "@ethect/walletconnect/relay";

const DEV = import.meta.env.DEV;

// `vp dev` runs on a local chain, a build on mainnet. VITE_RPC_URL is your own node.
const url = import.meta.env["VITE_RPC_URL"] as string | undefined;
const on = DEV ? anvil : mainnet;
export const chain = url ? on.pipe(Transport.http(url)) : on;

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

/** The three wallets that are not extensions. `vp dev` has a stand-in for each: see `dev.ts`. */
const Remote = Layer.mergeAll(
  SafeApp.layer(DEV ? { origins: [`http://localhost:${location.port}`] } : {}),
  CoinbaseWallet.layer({ ...app, ...(DEV && { url: `${location.origin}/__popup` }) }),
  DEV
    ? WalletConnect.onRelay(app).pipe(
        Layer.provide(Relay.webSocket({ url: `ws://${location.host}/__relay` })),
      )
    : WalletConnect.layer({ ...app, projectId: import.meta.env["VITE_REOWN_PROJECT_ID"] }),
);

/** Every wallet, in the order the page lists them. */
const Every = Wallets.all(
  SafeApp.wallets, // the Safe around the page
  Wallets.browser, // the extensions, or the app the page is open in
  CoinbaseWallet.wallets, // a passkey, in a popup
  WalletConnect.wallets(app), // a phone
);

/** What Coinbase Wallet and WalletConnect keep for the next visit. A browser may refuse it. */
const Storage = KeyValueStore.layerStorage(() => localStorage).pipe(
  Layer.catchCause(() => KeyValueStore.layerMemory),
);

/** The page has all of these, and signs with the wallet that is connected. */
const App = Signer.connected().pipe(
  Layer.provideMerge(Connection.layer({ initial: Connection.fromCookie(document.cookie) })),
  Layer.provideMerge(Every),
  Layer.provideMerge(Remote),
  Layer.provideMerge(Transport.layer(chain)),
  Layer.provide([FetchHttpClient.layer, Socket.layerWebSocketConstructorGlobal, Storage]),
);
export type Services = Layer.Success<typeof App>;

const runtime = ManagedRuntime.make(App);

/** Runs an effect that handles its failures: from a click, or for the life of the page. */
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

// The connection is kept in a cookie. The wallet of the last visit is asked again, with no prompt.
run(
  Stream.runForEach(Connection.changes, (state) =>
    Effect.sync(() => {
      document.cookie = Connection.toCookie(state);
    }),
  ),
);
run(Effect.ignore(Connection.reconnect));
