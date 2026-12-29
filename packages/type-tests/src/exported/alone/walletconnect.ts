/** WalletConnect alone: the module by its own path, and never the entry point, nor the relay's. */
import type { Chain } from "@ethect/core/Chain";
import * as WalletConnect from "@ethect/walletconnect/WalletConnect";
import { Effect } from "effect";

const metadata = { name: "Test dapp", description: "", url: "https://example.com", icons: [] };

export const layer = (chain: Chain) =>
  WalletConnect.layer({ projectId: "abc", metadata, chains: [chain] });
export const onRelay = (chain: Chain) => WalletConnect.onRelay({ metadata, chains: [chain] });
export const wallets = WalletConnect.wallets;
export const directory = WalletConnect.directory();
export const connect = (chain: Chain) => WalletConnect.connect({ chains: [chain] });
export const session = (chain: Chain) => Effect.flatMap(connect(chain), ({ approval }) => approval);
export const approved = (chain: Chain) => Effect.flatMap(session(chain), ({ get }) => get);
export const account = (chain: Chain) =>
  Effect.map(approved(chain), ({ accounts: [first] }) => first);
export const sessions = WalletConnect.sessions;
export const code = WalletConnect.code;
