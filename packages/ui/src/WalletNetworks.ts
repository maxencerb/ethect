import { Component } from "effect/ui";
import { WalletNetworks as Headless } from "./headless/WalletNetworks.ts";
import { commands } from "./internal/commands.ts";
import { walletNetworksOver } from "./internal/networks/view.ts";

export { WalletNetworksEvents } from "./headless/networks.def.ts";
export { WalletNetworksProps } from "./internal/networks/view.ts";

/**
 * The networks of the app, which are the chains its transport was given, and the one the wallet is on.
 * A press asks the wallet to go there.
 */
export const WalletNetworks = walletNetworksOver(Headless).pipe(Component.provide(commands));
