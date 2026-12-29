import { Effect, Layer, ManagedRuntime } from "effect";
import { FetchHttpClient } from "effect/http";
import { Socket } from "effect/socket";
import { Connection, Transport, Wallets } from "@ethect/core";
import { anvil, mainnet } from "@ethect/core/chains";
import { CoinbaseWallet } from "@ethect/core/coinbase";
import { SafeApp } from "@ethect/core/safe";
import { WalletUi } from "@ethect/ui";
import { WalletConnect } from "@ethect/walletconnect";
import { popular } from "@ethect/walletconnect/apps";
import { Relay } from "@ethect/walletconnect/relay";
import { localKey } from "./localKey.ts";

const DEV = import.meta.env.DEV;

// `vp dev` runs on a local chain, a build on mainnet. VITE_RPC_URL is your own node.
const url = import.meta.env["VITE_RPC_URL"] as string | undefined;
const chain = DEV ? anvil : mainnet;

/** Reads from the node of the chain. */
const Network = Transport.layer(chain.pipe(url ? Transport.http(url) : Transport.http()));

/** What Coinbase Wallet and a phone show of this page. */
const app = {
  metadata: {
    name: "Test dapp",
    description: "One page, every kind of wallet",
    url: location.origin,
    icons: [`${location.origin}/icon.svg`],
  },
};

/** The wallets that are not extensions. `vp dev` has a stand-in for each. */
const Remote = Layer.mergeAll(
  SafeApp.layer(DEV ? { origins: [`http://${location.host}`] } : {}),
  CoinbaseWallet.layer(DEV ? { ...app, url: `${location.origin}/stand-ins/popup.html` } : app),
  DEV
    ? WalletConnect.onRelay(app).pipe(
        Layer.provide(Relay.acrossTabs(Relay.webSocket(`ws://${location.host}/__stand-ins/relay`))),
      )
    : WalletConnect.layer({
        ...app,
        projectId: import.meta.env["VITE_REOWN_PROJECT_ID"] as string,
      }),
).pipe(Layer.provide(Wallets.storage));

/** Every wallet, in the order of the list. */
const Every = Wallets.all([
  SafeApp.wallets, // the Safe around the page
  Wallets.browser, // the extensions, or the app the page is open in
  CoinbaseWallet.wallets, // a passkey, in a popup
  DEV ? localKey() : Wallets.of([]), // an account of the local node
  WalletConnect.apps(popular), // the apps of a phone, each with its name
  WalletConnect.wallets, // any other one, by its code
]);

/** The button, and the wallet that is connected, also after a reload: the page signs with it. */
const App = WalletUi.element().pipe(
  Layer.provideMerge(Connection.page({ wallets: Every })),
  Layer.provide(Remote),
  Layer.provideMerge(Network),
  Layer.provide([Socket.layerWebSocketConstructorGlobal, FetchHttpClient.layer]),
);
export type Services = Layer.Success<typeof App>;

const runtime = ManagedRuntime.make(App);
runtime.runFork(Effect.void); // it starts with its first program: the button is there from now on

/** Runs an effect that handles its failures, from a click. */
export const run = <A>(effect: Effect.Effect<A, never, Services>) => runtime.runFork(effect);
