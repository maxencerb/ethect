import { Component } from "effect/ui";
import { WalletRequest as Headless } from "./headless/WalletRequest.ts";
import { commands } from "./internal/commands.ts";
import { walletRequestOver } from "./internal/request/view.ts";

export { WalletRequestEvents } from "./headless/request.def.ts";
export { WalletRequestProps } from "./internal/request/view.ts";

/**
 * What waits in the wallet: a message, a payment, another network. It says where to look, and has the
 * link that opens the app of a phone, or the button that opens the window a browser refused. It is
 * above the page and does not block it, and goes once the wallet answered.
 *
 * A wallet that is asked to connect is not shown here: {@link WalletList} shows it.
 */
export const WalletRequest = walletRequestOver(Headless).pipe(Component.provide(commands));
