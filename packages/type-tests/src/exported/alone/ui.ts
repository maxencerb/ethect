/** The wallet interface alone: a program that exports what it gives, and imports nothing of the core. */
import { Headless, WalletButton, WalletUi } from "@ethect/ui";
import { Effect, Stream } from "effect";

export const tag = WalletUi.element({ show: ["avatar", "name"] });
export const connected = WalletUi.connect;
export const chain = Effect.map(connected, (state) => state.chainId);
export const wallets = Stream.map(WalletUi.changes, (state) => state.wallets);
export const state = WalletUi.changes;
export const Button = WalletButton;
export const options: WalletUi.ElementOptions = { mascot: false };
export const Mine = Headless.WalletButton;
export const bare = Headless.layer();
export const screens = Stream.map(WalletUi.changes, (state) => Headless.screenOf(state));
export const moves = Stream.map(WalletUi.changes, (state) => Headless.networkScreenOf(state));
