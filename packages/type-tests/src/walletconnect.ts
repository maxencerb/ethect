/** WalletConnect as an application uses it: its layers, a code to show, and the session. */
import { type Call, Connection, type Eip1193, Signer, Transport, Wallets } from "@ethect/core";
import { base, mainnet } from "@ethect/core/chains";
import * as Alone from "@ethect/walletconnect/WalletConnect";
import { WalletConnect } from "@ethect/walletconnect";
import { Relay } from "@ethect/walletconnect/relay";
import * as Entry from "@ethect/walletconnect";
import * as RelayEntry from "@ethect/walletconnect/relay";
import { type DateTime, Effect, Layer, type Option, Redacted, type Scope, Stream } from "effect";
import type { KeyValueStore } from "effect/persistence/KeyValueStore";
import { FetchHttpClient } from "effect/http";
import { Socket } from "effect/socket";
import { expectType, type Same } from "./assert.js";

expectType<Same<keyof typeof Entry, "WalletConnect">>();
expectType<Same<keyof typeof RelayEntry, "Relay">>();
expectType<Same<typeof Alone.layer, typeof WalletConnect.layer>>();

const metadata: WalletConnect.Metadata = {
  name: "Test dapp",
  description: "",
  url: "https://example.com",
  icons: [],
};

// --- the layers ----------------------------------------------------------------

const chains = [mainnet, base] as const;
export const Live = WalletConnect.layer({ projectId: "abc", metadata, chains }).pipe(
  Layer.provide(Socket.layerWebSocketConstructorGlobal),
);
// with its relay, for a page that shows whether the network is there
expectType<
  Same<typeof Live, Layer.Layer<WalletConnect.WalletConnect | Relay.Relay, never, KeyValueStore>>
>();
// @ts-expect-error a wallet shows who asks: an app has to say it
WalletConnect.layer({ projectId: "abc", chains }).pipe(
  Layer.provide(Socket.layerWebSocketConstructorGlobal),
);
// @ts-expect-error a wallet is asked for the chains of the app
WalletConnect.layer({ projectId: "abc", metadata }).pipe(
  Layer.provide(Socket.layerWebSocketConstructorGlobal),
);
// @ts-expect-error a session is for one chain at least
WalletConnect.layer({ projectId: "abc", metadata, chains: [] }).pipe(
  Layer.provide(Socket.layerWebSocketConstructorGlobal),
);

// Another relay, whose URL may be a secret, with the same socket for every tab.
export const Own = WalletConnect.onRelay({ metadata, chains }).pipe(
  Layer.provide(Relay.acrossTabs(Relay.webSocket(Redacted.make("wss://relay.example")))),
  Layer.provide(Socket.layerWebSocketConstructorGlobal),
);
expectType<Same<typeof Own, Layer.Layer<WalletConnect.WalletConnect, never, KeyValueStore>>>();
expectType<Same<typeof Relay.memory, Layer.Layer<Relay.Relay>>>();
export const Tested = WalletConnect.onRelay({ metadata, chains, methods: ["personal_sign"] }).pipe(
  Layer.provide(Relay.memory),
);
expectType<Same<typeof Tested, Layer.Layer<WalletConnect.WalletConnect, never, KeyValueStore>>>();

// --- a code, and the wallet that scans it --------------------------------------

export const connect = WalletConnect.connect();
// for another chain than those of the layer, this once
expectType<Same<ReturnType<typeof WalletConnect.connect>, typeof connect>>();
export const onBase = WalletConnect.connect({ chains: [base] });
expectType<
  Same<
    typeof connect,
    Effect.Effect<
      WalletConnect.Pairing,
      WalletConnect.Error | Relay.Error,
      WalletConnect.WalletConnect
    >
  >
>();
expectType<
  Same<
    WalletConnect.Pairing["approval"],
    Effect.Effect<WalletConnect.Session, Signer.Rejected | WalletConnect.Error | Relay.Error>
  >
>();
// @ts-expect-error a session is for one chain at least
WalletConnect.connect({ chains: [] });
expectType<
  Same<
    typeof WalletConnect.code,
    Stream.Stream<Option.Option<WalletConnect.Code>, never, WalletConnect.WalletConnect>
  >
>();

// A session is a provider like any other, and has its signer.
declare const session: WalletConnect.Session;
export const provider: Eip1193.Provider = session;
expectType<Same<typeof session.signer, Layer.Layer<Signer.Signer | Signer.Sender>>>();
expectType<Same<WalletConnect.Approved["expiresAt"], DateTime.Utc>>();
expectType<Same<WalletConnect.Approved["accounts"], ReadonlyArray<WalletConnect.Account>>>();

export const outcome = connect.pipe(
  Effect.flatMap(({ approval }) => approval),
  Effect.catchTags({
    SignerRejected: () => Effect.succeed("refused"),
    WalletConnectError: ({ reason }) => Effect.succeed(reason),
    RelayError: ({ reason }) => Effect.succeed(reason),
  }),
);

// what went wrong inside a request, read from the failure of a signer
declare const failed: Signer.Error;
expectType<
  Same<
    ReturnType<typeof WalletConnect.reasonOf>,
    Option.Option<WalletConnect.Error["reason"] | Relay.Error["reason"]>
  >
>();
export const reason = WalletConnect.reasonOf(failed);

// --- as a wallet of the list ---------------------------------------------------

expectType<Same<typeof WalletConnect.id, "walletConnect">>();
expectType<
  Same<
    typeof WalletConnect.wallets,
    Layer.Layer<Wallets.Wallets, never, WalletConnect.WalletConnect>
  >
>();
export const App = Signer.connected().pipe(
  Layer.provideMerge(Connection.layer()),
  Layer.provideMerge(Wallets.all([Wallets.browser, WalletConnect.wallets])),
  Layer.provideMerge(Live),
  Layer.provideMerge(
    Transport.chains([
      mainnet.pipe(Transport.http("https://mainnet.example")),
      base.pipe(Transport.http("https://base.example")),
    ]),
  ),
  Layer.provide(FetchHttpClient.layer),
);
expectType<
  Same<
    typeof App,
    Layer.Layer<
      | Signer.Signer
      | Signer.Sender
      | Connection.Connection
      | Wallets.Wallets
      | WalletConnect.WalletConnect
      | Relay.Relay
      | Transport.Chains
      | Call.Reader,
      never,
      KeyValueStore
    >
  >
>();

// --- a relay of your own ----------------------------------------------------------

export const silent = Layer.succeed(Relay.Relay)({
  id: Effect.succeed("silent"),
  publish: () => Effect.void,
  subscribe: () => Effect.void,
  refresh: () => Effect.void,
  changes: Stream.never,
});
expectType<Same<typeof Relay.changes, Stream.Stream<Relay.State, never, Relay.Relay>>>();
expectType<
  Same<
    ReturnType<Relay.Relay["Service"]["subscribe"]>,
    Effect.Effect<void, Relay.Error, Scope.Scope>
  >
>();
