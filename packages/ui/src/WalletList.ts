import { Component } from "effect/ui";
import { WalletList as Headless } from "./headless/WalletList.ts";
import { commands } from "./internal/commands.ts";
import { walletListOver } from "./internal/list/view.ts";

export { WalletListEvents } from "./headless/list.def.ts";
export { WalletListProps } from "./internal/list/view.ts";

/**
 * The wallets to pick from, then what the picked one asks for: a code to scan, a link to its app, a
 * window to answer in. For a page of your own, or a dialog of your own: {@link WalletButton} has it.
 */
export const WalletList = walletListOver(Headless).pipe(Component.provide(commands));
