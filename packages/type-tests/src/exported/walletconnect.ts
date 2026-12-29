/** WalletConnect in the exports of a library: its layers, and what an app does with a session. */
import type { Signer } from "@ethect/core";
import { base, mainnet } from "@ethect/core/chains";
import { WalletConnect } from "@ethect/walletconnect";
import { popular, rainbow } from "@ethect/walletconnect/apps";
import { Effect, Stream } from "effect";

const metadata = { name: "Test dapp", description: "", url: "https://example.com", icons: [] };

export const layer = WalletConnect.layer({
  projectId: "abc",
  metadata,
  chains: [mainnet, base],
});
export const onRelay = WalletConnect.onRelay({ metadata, chains: [mainnet] });
export const everyChain = WalletConnect.layer({ projectId: "abc", metadata });
export const everyChainOnRelay = WalletConnect.onRelay({ metadata });
export const asked = (options: WalletConnect.Options) => WalletConnect.onRelay(options);
export const wallets = WalletConnect.wallets;
export const apps = WalletConnect.apps(popular);
export const directory = WalletConnect.directory();
export const project = WalletConnect.Project.use((project) => Effect.succeed(project));
export const ours = { ...rainbow, icon: "/wallets/rainbow.svg" };
export const pairing = WalletConnect.connect({ app: rainbow });

export const connect = WalletConnect.connect();
export const session = Effect.flatMap(connect, ({ approval }) => approval);
export const approved = Effect.flatMap(session, ({ get }) => get);
export const accounts = Effect.map(approved, ({ accounts: [first] }) => first);
export const peer = Effect.map(session, (session) => session.peer);
export const signer = Effect.map(session, (session) => session.signer);

export const sessions = WalletConnect.sessions;
export const changes = Stream.map(WalletConnect.changes, ([latest]) => latest);
export const code = WalletConnect.code;

export class NoWallet extends WalletConnect.Error {}
export const connecting = <const Chains extends WalletConnect.Options["chains"]>(chains: Chains) =>
  Effect.map(WalletConnect.connect({ chains }), (pairing) => ({ chains, pairing }));
export const reasonOf = (error: Signer.Error) => WalletConnect.reasonOf(error);
