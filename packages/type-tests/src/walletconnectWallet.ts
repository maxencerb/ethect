/** A wallet on WalletConnect as an application writes it: its layers, a proposal, a request. */
import { Abi, type Address, type Call, type Hex, Signer, Transport, type Tx } from "@ethect/core";
import { base, mainnet } from "@ethect/core/chains";
import { WalletConnect } from "@ethect/walletconnect";
import { Relay } from "@ethect/walletconnect/relay";
import { Wallet } from "@ethect/walletconnect/wallet";
import * as Entry from "@ethect/walletconnect/wallet";
import * as Alone from "@ethect/walletconnect/wallet/Wallet";
import { Context, type DateTime, Effect, Layer, type Redacted, Stream } from "effect";
import type { KeyValueStore } from "effect/persistence/KeyValueStore";
import { FetchHttpClient } from "effect/http";
import { Socket } from "effect/socket";
import { expectType, type Same } from "./assert.js";

expectType<Same<keyof typeof Entry, "Wallet">>();
expectType<Same<typeof Alone.layer, typeof Wallet.layer>>();

const metadata: Wallet.Metadata = {
  name: "Test wallet",
  description: "",
  url: "https://wallet.example.com",
  icons: [],
};

// --- the layers ----------------------------------------------------------------

export const Live = Wallet.layer({ projectId: "abc", metadata });
// with its relay, for a page that shows whether the network is there
expectType<
  Same<
    typeof Live,
    Layer.Layer<Wallet.Wallet | Relay.Relay, never, KeyValueStore | Socket.WebSocketConstructor>
  >
>();
// @ts-expect-error an app shows who answers: a wallet has to say it
Wallet.layer({ projectId: "abc" });

export const Both = Layer.mergeAll(
  WalletConnect.onRelay({ metadata, chains: [mainnet] }),
  Wallet.onRelay({ metadata }),
).pipe(Layer.provide(Relay.memory));
expectType<
  Same<typeof Both, Layer.Layer<WalletConnect.WalletConnect | Wallet.Wallet, never, KeyValueStore>>
>();

// --- a code, and its app -------------------------------------------------------

export const pair = Wallet.pair("wc:");
expectType<Same<typeof pair, Effect.Effect<void, Wallet.Error | Relay.Error, Wallet.Wallet>>>();
expectType<Same<typeof Wallet.proposals, Stream.Stream<Wallet.Proposal, never, Wallet.Wallet>>>();

export const approve = Effect.fnUntraced(function* (proposal: Wallet.Proposal) {
  expectType<Same<typeof proposal.expiresAt, DateTime.Utc>>();
  const accounts = yield* Signer.accounts;
  return yield* proposal.approve({ chains: [mainnet, base], accounts });
});
expectType<
  Same<
    ReturnType<typeof approve>,
    Effect.Effect<Wallet.Session, Signer.Error | Wallet.Error | Relay.Error, Signer.Signer>
  >
>();
export const shownFirst = ({ preview }: Wallet.Proposal) =>
  preview({ chains: [mainnet], accounts: [] });
expectType<Same<ReturnType<typeof shownFirst>, Effect.Effect<Wallet.Approved, Wallet.Error>>>();
export const needed = ({ required }: Wallet.Proposal) => required.chainIds;
expectType<Same<ReturnType<typeof needed>, ReadonlyArray<number>>>();
// @ts-expect-error a session has the accounts of somebody
export const nobody = (proposal: Wallet.Proposal) => proposal.approve({ chains: [mainnet] });

// --- what it asks --------------------------------------------------------------

type Needs = Wallet.Wallet | Signer.Signer | Signer.Sender | Transport.Chains;

/** Each question has its own fields, under its tag. */
export const shown = ({ ask }: Wallet.Request): string | undefined => {
  switch (ask._tag) {
    case "Message":
      expectType<Same<typeof ask.message, Hex.Hex>>();
      return ask.text;
    case "TypedData":
      expectType<Same<typeof ask.data, Signer.TypedData>>();
      return ask.data.primaryType;
    case "Transaction":
      expectType<Same<typeof ask.call, Call.Encoded>>();
      expectType<Same<typeof ask.fields, Tx.Fields>>();
      return ask.from;
    case "Calls":
      expectType<Same<typeof ask.from, Address.Address>>();
      return ask.id;
    case "Read":
    case "Other":
      // @ts-expect-error nobody signs it
      return ask.from;
  }
};

export const answer = (request: Wallet.Request) => Wallet.answer(request);
expectType<Same<ReturnType<typeof answer>, Effect.Effect<boolean, never, Needs>>>();
export const handled = (request: Wallet.Request) => Wallet.handle(request);
expectType<
  Same<
    ReturnType<typeof handled>,
    Effect.Effect<object | string | number | boolean | null, Wallet.Refusal, Needs>
  >
>();

export const cost = (request: Wallet.Request) => Wallet.estimate(request);
expectType<
  Same<
    ReturnType<typeof cost>,
    Effect.Effect<
      { readonly fee: bigint; readonly maxFee: bigint; readonly request: Wallet.Request },
      | Tx.Reverted<never>
      | Tx.Unsupported
      | Signer.Error
      | Abi.Error
      | Transport.Error
      | Transport.UnknownChain,
      Transport.Chains
    >
  >
>();

declare const watch: Effect.Effect<boolean, Wallet.Refusal, Transport.Transport>;
export const own = (request: Wallet.Request) => request.answerWith(watch);
expectType<Same<ReturnType<typeof own>, Effect.Effect<boolean, never, Transport.Transport>>>();
export const wrong = (request: Wallet.Request) =>
  // @ts-expect-error an app is told a code and a message: any other failure is turned into one
  request.answerWith(Effect.fail("no"));
export const silent = (request: Wallet.Request) =>
  // @ts-expect-error an app told of nothing would take it for done: `null` says that there is nothing
  request.answerWith(Effect.void);
export const nothing = (request: Wallet.Request) => request.answerWith(Effect.succeed(null));
expectType<Same<typeof Wallet.visible, (text: string) => string>>();

// --- a person, and their yes ---------------------------------------------------

class Screen extends Context.Service<Screen, { readonly name: string }>()("Screen") {}
declare const confirm: (
  question: Wallet.Proposal | Wallet.Request,
) => Effect.Effect<boolean, never, Screen>;

export const run = Wallet.run({
  onProposal: Effect.fnUntraced(function* (proposal) {
    const yes = yield* confirm(proposal);
    if (yes !== true) return yield* proposal.reject;
    yield* proposal.approve({ chains: [mainnet], accounts: yield* Signer.accounts });
  }),
  onRequest: Effect.fnUntraced(function* (request) {
    const yes = yield* confirm(request);
    yield* yes === true ? Wallet.answer(request) : request.reject;
  }),
});
expectType<Same<typeof run, Effect.Effect<never, never, Needs | Screen>>>();

export const forgotten = Effect.fnUntraced(function* (request: Wallet.Request) {
  const yes = confirm(request);
  // @ts-expect-error an effect is not a yes: nobody was asked
  yield* yes === true ? Wallet.answer(request) : request.reject;
});
// @ts-expect-error a wallet answers both
Wallet.run({ onRequest: Wallet.answer });

// --- the whole -----------------------------------------------------------------

declare const key: Redacted.Redacted<string>;
export const robot = Wallet.unattended({ chains: [mainnet, base] });
expectType<Same<typeof robot, Effect.Effect<never, never, Needs>>>();
export const running = robot.pipe(
  Effect.provide([
    Signer.privateKey(key),
    Transport.chains([mainnet, base].map(Transport.publicNode)),
  ]),
  Effect.provide(FetchHttpClient.layer),
  Effect.provide(Live),
);

export const all = Effect.gen(function* () {
  const [session] = yield* Wallet.sessions;
  if (session === undefined) return undefined;
  yield* session.update({ chains: [base], accounts: [] });
  yield* session.emit({ name: "chainChanged", data: 8453, chainId: 8453 });
  const { accounts } = yield* session.get;
  expectType<Same<typeof accounts, ReadonlyArray<Wallet.Account>>>();
  return accounts;
});

expectType<Same<typeof Wallet.ended, Stream.Stream<Wallet.Ended, never, Wallet.Wallet>>>();
export const whoEnded = ({ _tag, session }: Wallet.Ended) => {
  expectType<Same<typeof _tag, "App" | "Wallet" | "Expired">>();
  return session.app.name;
};
