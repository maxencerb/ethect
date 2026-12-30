import { Component } from "effect/ui";
import { WalletButton as Headless } from "./headless/WalletButton.ts";
import { walletButtonOver } from "./internal/button/view.ts";
import { commands } from "./internal/commands.ts";

export { WalletButtonEvents } from "./headless/button.def.ts";
export { WalletButtonProps } from "./internal/button/view.ts";

/**
 * The button that connects a wallet, and everything it opens: the list of wallets, then the account
 * and the networks, in a dialog or in the sheet of a phone. It also shows what waits in the wallet.
 */
export const WalletButton = walletButtonOver(Headless).pipe(Component.provide(commands));
