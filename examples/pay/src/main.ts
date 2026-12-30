import { Effect, Layer } from "effect";
import { BrowserHost } from "effect/ui/html";
import { FetchHttpClient } from "effect/http";
import { KeyValueStore } from "effect/persistence";
import { Connection, Transport, Wallets } from "@ethect/core";
import { anvil, mainnet } from "@ethect/core/chains";
import { WalletUi } from "@ethect/ui";
import "@ethect/ui/styles.css";
import { Pay } from "./Pay.ts";

// `vp dev` runs on a local chain, a build on mainnet. VITE_RPC_URL is your own node: when it says
// nothing for ten seconds, it does not answer.
const url = import.meta.env["VITE_RPC_URL"];
const network = import.meta.env.DEV ? anvil : mainnet;
const node = url ? Transport.http(url, { timeout: "10 seconds" }) : Transport.http();

// The page is a layer too. What it needs of a wallet and of a chain are the layers below it.
BrowserHost.mount(Pay, {}, document.getElementById("app")!).pipe(
  Layer.provide(WalletUi.layer()),
  // The wallets that are installed, and the one that is connected, also at the next visit.
  Layer.provide(Connection.page({ wallets: Wallets.browser })),
  Layer.provide(Transport.layer(network.pipe(node))),
  Layer.provide(FetchHttpClient.layer),
  // Where a payment that is not over is kept for the next visit.
  Layer.provide(KeyValueStore.layerStorage(() => localStorage)),
  Layer.launch,
  Effect.runFork,
);
