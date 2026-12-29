/** A program of this wallet alone: it imports `@ethect/core/coinbase`, and never `@ethect/core`. */
import { CoinbaseWallet, Popup } from "@ethect/core/coinbase";

export const wallets = CoinbaseWallet.wallets;
export const provider = CoinbaseWallet.provider;
export const blocked = CoinbaseWallet.blocked;
export const layer = CoinbaseWallet.layer;
export const everyChain = CoinbaseWallet.layer({ metadata: { name: "Test dapp" } });
export const popup = Popup.browser;
