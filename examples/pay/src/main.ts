import { Effect, Layer } from "effect";
import { BrowserHost } from "effect/ui/html";
import { Connection, Transport, Wallets } from "@ethect/core";
import { anvil, mainnet } from "@ethect/core/chains";
import { Pay } from "./Pay.ts";

// `vp dev` runs on a local chain, a build on mainnet. VITE_RPC_URL is your own node: when it says
// nothing for ten seconds, it does not answer.
const url = import.meta.env["VITE_RPC_URL"];
const network = import.meta.env.DEV ? anvil : mainnet;
const chain = url ? network.pipe(Transport.http(url, { timeout: "10 seconds" })) : network;

const Network = Transport.layer(chain);

/**
 * The wallets that are installed, and the signer of the one that is connected. A cookie remembers it
 * for the next visit.
 */
const Wallet = Connection.page({ wallets: Wallets.browser });

// The page is a layer too. What it needs of a chain and of a wallet are the layers below it.
BrowserHost.mount(Pay, {}, document.getElementById("app")!).pipe(
  Layer.provide(Wallet),
  Layer.provide(Network),
  Layer.launch,
  Effect.runFork,
);
