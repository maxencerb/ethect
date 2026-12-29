/** The passkey wallet of Coinbase, as an application puts it in its list of wallets. */
import {
  type Address,
  Connection,
  type Eip1193,
  Signer,
  Transport,
  type Tx,
  Wallets,
} from "@ethect/core";
import { base, mainnet } from "@ethect/core/chains";
import { CoinbaseWallet, Popup } from "@ethect/core/coinbase";
import { TestCoinbase, type TestWallet } from "@ethect/core/testing";
import { Effect, Layer, type Option, type Scope, type Stream } from "effect";
import { KeyValueStore } from "effect/persistence";
import { FetchHttpClient, type HttpClient } from "effect/http";
import { expectType, type Same } from "./assert.js";

const metadata = { name: "Test dapp", icons: ["https://example.com/icon.png"] };

// --- the layers: what the wallet keeps is in a store, and its reads go over HTTP. A function that
// is passed as it is has the type of its last signature: the one that is given the chains ---
type Needs = KeyValueStore.KeyValueStore | HttpClient.HttpClient;
expectType<
  Same<
    ReturnType<typeof CoinbaseWallet.layer>,
    Layer.Layer<CoinbaseWallet.CoinbaseWallet, never, Needs>
  >
>();
expectType<
  Same<
    ReturnType<typeof CoinbaseWallet.onPopup>,
    Layer.Layer<CoinbaseWallet.CoinbaseWallet, never, Needs | Popup.Popup>
  >
>();
expectType<
  Same<
    typeof CoinbaseWallet.wallets,
    Layer.Layer<Wallets.Wallets, never, CoinbaseWallet.CoinbaseWallet>
  >
>();

// with no chains, those of the app: the type says that they are needed, and what gives them ends it
const Every = CoinbaseWallet.layer({ metadata });
expectType<
  Same<typeof Every, Layer.Layer<CoinbaseWallet.CoinbaseWallet, never, Needs | Transport.Chains>>
>();
const EveryOnPopup = CoinbaseWallet.onPopup({ metadata });
expectType<
  Same<
    typeof EveryOnPopup,
    Layer.Layer<CoinbaseWallet.CoinbaseWallet, never, Needs | Popup.Popup | Transport.Chains>
  >
>();
export const Said = Every.pipe(
  Layer.provide(Transport.chains([mainnet, base].map(Transport.http()))),
  Layer.provide([FetchHttpClient.layer, Wallets.storage]),
);
expectType<Same<typeof Said, Layer.Layer<CoinbaseWallet.CoinbaseWallet>>>();
export const SaidAlone = Every.pipe(
  Layer.provide(Transport.layer(base.pipe(Transport.http()))),
  Layer.provide([FetchHttpClient.layer, Wallets.storage]),
);
expectType<
  Same<typeof SaidAlone, Layer.Layer<CoinbaseWallet.CoinbaseWallet, Transport.UnknownChain>>
>();

const Coinbase = CoinbaseWallet.layer({ metadata, chains: [base, mainnet] }).pipe(
  Layer.provide(KeyValueStore.layerStorage(() => localStorage)),
);

export const App = Signer.connected().pipe(
  Layer.provideMerge(Connection.layer()),
  Layer.provideMerge(Wallets.all([Wallets.browser, CoinbaseWallet.wallets])),
  Layer.provideMerge(Coinbase),
  Layer.provideMerge(Transport.layer(base.pipe(Transport.http("https://base.example")))),
  Layer.provide(FetchHttpClient.layer),
);
// nothing is left to give, and only the node can fail
expectType<Same<Layer.Services<typeof App>, never>>();
expectType<Same<Layer.Error<typeof App>, Transport.UnknownChain>>();

export const everything = CoinbaseWallet.layer({
  metadata,
  chains: [base],
  url: "https://keys.example.com/connect",
  loadTimeout: "10 seconds",
}).pipe(Layer.provide(FetchHttpClient.layer));

export const renamed = CoinbaseWallet.wallets.pipe(
  Wallets.map((wallet) => ({ ...wallet, name: "Passkey wallet" })),
);

// options that a program read somewhere, passed on
declare const read: Effect.Effect<CoinbaseWallet.Options>;
export const Read = Layer.unwrap(Effect.map(read, CoinbaseWallet.layer));
expectType<Same<typeof Read, Layer.Layer<CoinbaseWallet.CoinbaseWallet, never, Needs>>>();

// @ts-expect-error an account is on a chain: there is a first one
CoinbaseWallet.layer({ metadata, chains: [] });
declare const some: { readonly metadata: typeof metadata; readonly chains: Array<typeof base> };
// @ts-expect-error a list that may be empty is not left out: say which it is
CoinbaseWallet.layer(some);
// @ts-expect-error the wallet shows who asks
CoinbaseWallet.layer({ chains: [base] });

// --- what a page shows, and the provider alone ---
expectType<
  Same<
    typeof CoinbaseWallet.blocked,
    Stream.Stream<Option.Option<CoinbaseWallet.Blocked>, never, CoinbaseWallet.CoinbaseWallet>
  >
>();
expectType<Same<CoinbaseWallet.Blocked["open"], Effect.Effect<void>>>();
expectType<Same<CoinbaseWallet.Blocked["message"], string>>();
expectType<
  Same<
    typeof CoinbaseWallet.provider,
    Effect.Effect<Eip1193.Provider, never, CoinbaseWallet.CoinbaseWallet>
  >
>();
expectType<Same<typeof Popup.browser, Layer.Layer<Popup.Popup>>>();
expectType<Same<Popup.Refused["_tag"], "PopupRefused">>();

expectType<Same<typeof CoinbaseWallet.id, "com.coinbase.keys">>();

// --- a test's wallet ---
declare const alice: Address.Address;
export const tested = TestCoinbase.make({
  accounts: [alice],
  chains: [base],
  approve: ({ method }) => Effect.succeed(method !== "personal_sign"),
  silent: ["eth_requestAccounts"],
});
expectType<
  Same<
    typeof tested,
    Effect.Effect<TestCoinbase.TestCoinbase, never, Transport.Transport | Scope.Scope>
  >
>();
expectType<Same<TestCoinbase.TestCoinbase["wallet"], TestWallet.TestWallet>>();
expectType<
  Same<TestCoinbase.TestCoinbase["layer"], Layer.Layer<Popup.Popup | HttpClient.HttpClient>>
>();

// what the wallet cannot do has a reason of its own
expectType<Same<Extract<Tx.Unsupported["reason"]["_tag"], "Creation">, "Creation">>();
