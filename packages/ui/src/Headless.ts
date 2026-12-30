/**
 * The components with no look: what they know and do, and your own markup.
 *
 * ```text
 * WalletButton      connects, or opens the account: a dialog, and the panel that is open in it
 * WalletList        the wallets, and what there is to say of the one that is asked
 * WalletAccount     the account, its balance, a copy of its address, the way out
 * WalletNetworks    the networks, and a change of them
 * WalletRequest     what waits in the wallet
 * WalletCode        a code to scan, and the link that opens an app with it
 *
 * layer             what they need, and nothing that is drawn
 *
 * accountOf, walletsOf, networksOf, screenOf, networkScreenOf, requestOf, qr
 *                   the same as plain functions of the state, for React, Vue or no framework
 * ```
 *
 * Each component gives its `view` parts to put on your own elements, `button(h.button)`, and what they show.
 */
export * from "./headless/plain.ts";
export * from "./headless/WalletAccount.ts";
export * from "./headless/WalletButton.ts";
export * from "./headless/WalletCode.ts";
export * from "./headless/WalletList.ts";
export * from "./headless/WalletNetworks.ts";
export * from "./headless/WalletRequest.ts";
export { bare as layer } from "./internal/layer.ts";
export type { Screen } from "./internal/list/screen.ts";
export { qr } from "./internal/look/drawn.ts";
export type { Action } from "./internal/look/screen.ts";
export type {
  ShownAccount as Account,
  ShownBalance as Balance,
  ShownNetwork as Network,
  ShownWallet as Wallet,
} from "./internal/look/shown.ts";
export type { NetworkScreen } from "./internal/networks/screen.ts";
export type { RequestScreen } from "./internal/request/screen.ts";
