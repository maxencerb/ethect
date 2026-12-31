import { Component } from "effect/ui";
import { WalletRequest as Headless } from "./headless/WalletRequest.ts";
import { commands } from "./internal/commands.ts";
import { walletRequestOver } from "./internal/request/view.ts";

export { WalletRequestEvents } from "./headless/request.def.ts";
export { WalletRequestProps } from "./internal/request/view.ts";

/**
 * What waits in the wallet: a message, a payment, another network. A reminder in a corner leaves
 * the page free. A link to an app or a button to open a blocked window is in a modal dialog.
 * Both go once the wallet answers.
 *
 * A wallet that is asked to connect is not shown here: {@link WalletList} shows it.
 */
export const WalletRequest = walletRequestOver(Headless).pipe(Component.provide(commands));
