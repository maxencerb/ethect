/** A wallet alone: the module by its own path, and never an entry point. */
import type { Chain } from "@ethect/core/Chain";
import * as Wallet from "@ethect/walletconnect/wallet/Wallet";
import { Stream } from "effect";

const metadata = { name: "Test wallet", description: "", url: "https://example.com", icons: [] };

export const layer = Wallet.layer({ projectId: "abc", metadata });
export const onRelay = Wallet.onRelay({ metadata });
export const approve = (chain: Chain, { approve }: Wallet.Proposal) =>
  approve({ chains: [chain], accounts: [] });
export const asks = Stream.map(Wallet.requests, ({ ask }) => ask);
export const answer = Wallet.answer;
export const handle = Wallet.handle;
export const sessions = Wallet.sessions;
export const unattended = (chain: Chain) => Wallet.unattended({ chains: [chain] });
