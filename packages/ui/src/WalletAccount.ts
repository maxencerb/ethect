import { Component } from "effect/ui";
import { WalletAccount as Headless } from "./headless/WalletAccount.ts";
import { walletAccountOver } from "./internal/account/view.ts";
import { commands } from "./internal/commands.ts";

export { WalletAccountEvents } from "./headless/account.def.ts";
export { WalletAccountProps } from "./internal/account/view.ts";

/**
 * The account that is connected: its name, its address to copy, its network, its balance, its wallet
 * and what that can do, with the ways to change each and to leave.
 */
export const WalletAccount = walletAccountOver(Headless).pipe(Component.provide(commands));
