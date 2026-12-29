/**
 * The passkey wallet of Coinbase. The chains, the wallets and the provider it is made of are of
 * modules this file does not import.
 */
import { CoinbaseWallet, Popup } from "@ethect/core/coinbase";
import { TestCoinbase } from "@ethect/core/testing";
import { Effect, Stream } from "effect";

export const wallets = CoinbaseWallet.wallets;
export const blocked = CoinbaseWallet.blocked;
export const provider = CoinbaseWallet.provider;
export const layer = CoinbaseWallet.layer;
export const onPopup = (options: CoinbaseWallet.Options) => CoinbaseWallet.onPopup(options);
export const everyChain = CoinbaseWallet.layer({ metadata: { name: "Test dapp" } });
export const everyChainOnPopup = CoinbaseWallet.onPopup({ metadata: { name: "Test dapp" } });
export const first = Stream.runHead(CoinbaseWallet.blocked);
export const service = CoinbaseWallet.CoinbaseWallet.use((wallet) => Effect.succeed(wallet));
export const browser = Popup.browser;
export const open = Popup.Popup.use((popup) =>
  popup.open(new URL("https://keys.example.com"), () => {}),
);
export const test = <const Options extends TestCoinbase.Options>(options: Options) =>
  Effect.map(TestCoinbase.make(options), (coinbase) => ({ coinbase, options }));
