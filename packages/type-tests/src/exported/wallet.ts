/** A wallet on WalletConnect in the exports of a library. */
import { mainnet } from "@ethect/core/chains";
import { Wallet } from "@ethect/walletconnect/wallet";
import { Effect, Stream } from "effect";

const metadata = { name: "Test wallet", description: "", url: "https://example.com", icons: [] };

export const layer = Wallet.layer({ projectId: "abc", metadata });
export const onRelay = Wallet.onRelay({ metadata });

export const pair = Wallet.pair;
export const proposals = Wallet.proposals;
export const apps = Stream.map(Wallet.proposals, ({ app }) => app);
export const approve = ({ approve }: Wallet.Proposal) =>
  approve({ chains: [mainnet], accounts: [] });

export const preview = ({ preview }: Wallet.Proposal) =>
  preview({ chains: [mainnet], accounts: [] });
export const wanted = ({ optional, required }: Wallet.Proposal) => ({ optional, required });

export const requests = Wallet.requests;
export const asks = Stream.map(Wallet.requests, ({ ask }) => ask);
export const messages = Stream.map(asks, (ask) => (ask._tag === "Message" ? ask : undefined));
export const answer = Wallet.answer;
export const costs = Stream.mapEffect(Wallet.requests, Wallet.estimate);
export const handled = Stream.mapEffect(Wallet.requests, Wallet.handle);
export const answerWith = <R>(
  request: Wallet.Request,
  work: Effect.Effect<string, Wallet.Refusal, R>,
) => request.answerWith(work);

export const sessions = Wallet.sessions;
export const changes = Stream.map(Wallet.changes, ([latest]) => latest);
export const ended = Wallet.ended;
export const endedBy = Stream.map(Wallet.ended, ({ _tag, session }) => ({ _tag, session }));
export const approved = Effect.flatMap(sessions, ([session]) => session!.get);
export const methods = Wallet.methods;
export const run = Wallet.run;
export const asking = Wallet.run({ onProposal: approve, onRequest: ({ reject }) => reject });
export const visible = Wallet.visible;
export const unattended = Wallet.unattended({ chains: [mainnet] });

export class Refused extends Wallet.Refusal {}
export class NoApp extends Wallet.Error {}
