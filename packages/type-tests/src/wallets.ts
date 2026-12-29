/** Wallets, the connection and the signer that follows it, as an application puts them together. */
import {
  type Address,
  type Call,
  Connection,
  type Eip1193,
  Signer,
  Transport,
  Wallets,
} from "@ethect/core";
import { base, mainnet } from "@ethect/core/chains";
import { Effect, Layer, Option, Stream } from "effect";
import { FetchHttpClient } from "effect/http";
import { expectType, type Same } from "./assert.js";

declare const provider: Eip1193.Provider;

// --- the wallets ---------------------------------------------------------------

// A wallet of your own: its provider is an effect, run when the user picks it.
export const ledger: Wallets.Wallet = {
  id: "com.ledger",
  name: "Ledger",
  provider: Effect.succeed(provider),
};
export const Sources = Wallets.all([Wallets.browser, Wallets.of([ledger])]);
expectType<Same<typeof Sources, Layer.Layer<Wallets.Wallets>>>();
expectType<Same<typeof Wallets.browser, Layer.Layer<Wallets.Wallets>>>();
expectType<
  Same<typeof Wallets.get, Effect.Effect<ReadonlyArray<Wallets.Wallet>, never, Wallets.Wallets>>
>();
expectType<
  Same<typeof Wallets.changes, Stream.Stream<ReadonlyArray<Wallets.Wallet>, never, Wallets.Wallets>>
>();
expectType<Same<Wallets.Wallet["provider"], Effect.Effect<Eip1193.Provider, Signer.Error>>>();
// the rest of a long list, which may be out of reach
expectType<Same<typeof Wallets.more, Effect.Effect<void, Wallets.Error, Wallets.Wallets>>>();

// The wallet around the page, and what a wallet ends when the user leaves it: both can be left out.
export const phone: Wallets.Wallet = { ...ledger, host: true, disconnect: Effect.void };
expectType<Same<Wallets.Wallet["disconnect"], Effect.Effect<void> | undefined>>();
// @ts-expect-error ending a session cannot fail: its source says what happens then
export const failing: Wallets.Wallet = { ...ledger, disconnect: Effect.fail("offline") };
// What a wallet does to forget the page is its own to say, and as a session's end it cannot fail.
export const forgetting: Wallets.Wallet = { ...ledger, forget: Effect.void };
expectType<Same<Wallets.Wallet["forget"], Effect.Effect<void> | undefined>>();
// @ts-expect-error it cannot fail
export const stubborn: Wallets.Wallet = { ...ledger, forget: Effect.fail("offline") };

// @ts-expect-error a source is a layer of wallets, not a list
Wallets.all([ledger]);
// @ts-expect-error a wallet has a name to show
export const nameless: Wallets.Wallet = { id: "com.ledger", provider: ledger.provider };

// --- the app -------------------------------------------------------------------

export const App = (cookie: string | undefined) =>
  Signer.connected({ onWrongChain: "switch" }).pipe(
    Layer.provideMerge(Connection.layer({ initial: Connection.fromJson(cookie) })),
    Layer.provideMerge(Sources),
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
    ReturnType<typeof App>,
    Layer.Layer<
      | Signer.Signer
      | Signer.Sender
      | Connection.Connection
      | Wallets.Wallets
      | Transport.Chains
      | Call.Reader
    >
  >
>();
expectType<
  Same<
    ReturnType<typeof Signer.connected>,
    Layer.Layer<Signer.Signer | Signer.Sender, never, Connection.Connection>
  >
>();
expectType<
  Same<
    ReturnType<typeof Connection.layer>,
    Layer.Layer<Connection.Connection, never, Wallets.Wallets>
  >
>();

// @ts-expect-error a wallet switches or fails: it does not ignore the chain
Signer.connected({ onWrongChain: "ignore" });
// @ts-expect-error what storage held is read with `Connection.fromJson` first
Connection.layer({ initial: '{"v":1}' });

export const remembered = Connection.remembered({
  reconnectTimeout: "5 seconds",
  name: "wallet",
  maxAge: "30 days",
  sameSite: "strict",
});
expectType<Same<typeof remembered, ReturnType<typeof Connection.layer>>>();
// @ts-expect-error what storage held is the cookie
Connection.remembered({ initial: { _tag: "Disconnected" } });

// --- the connection --------------------------------------------------------------

// A click on a wallet. A refusal is a value, and so is every other failure.
export const picked = (wallet: Wallets.Wallet) =>
  Connection.connect(wallet).pipe(
    Effect.catchTag("SignerRejected", () => Connection.get),
    Effect.catchTag("SignerError", (error) => Effect.succeed(error.reason)),
  );
expectType<
  Same<
    ReturnType<typeof picked>,
    Effect.Effect<Connection.State | Signer.Error["reason"], never, Connection.Connection>
  >
>();

// What a page shows: the four states, told apart by `status`.
export const shown = (state: Connection.State): Address.Address | string => {
  switch (state._tag) {
    case "Disconnected":
      expectType<Same<typeof state.left, string | undefined>>();
      return "Connect";
    case "Connecting":
      return `Confirm in ${state.wallet}`;
    case "Reconnecting":
      // what storage held may have no account
      expectType<Same<typeof state.accounts, ReadonlyArray<Address.Address>>>();
      return state.accounts[0] ?? "Connect";
    case "Connected":
      // a connection has one: the first needs no check
      expectType<
        Same<typeof state.accounts, readonly [Address.Address, ...Array<Address.Address>]>
      >();
      return state.accounts[0];
  }
};

// What waits for the person in their wallet, and what the page shows for it.
expectType<
  Same<
    typeof Connection.waiting,
    Stream.Stream<Option.Option<Connection.Waiting>, never, Connection.Connection>
  >
>();
export const drawn = (waiting: Connection.Waiting) =>
  Option.map(waiting.shows, (shown) => {
    switch (shown._tag) {
      case "Code":
        return shown.uri;
      case "Window":
        expectType<Same<typeof shown.open, Effect.Effect<void>>>();
        return "Open the window";
      case "App":
        return shown.link;
    }
  });
expectType<Same<ReturnType<typeof drawn>, Option.Option<string>>>();

export const switched = [Connection.switchChain(8453), Connection.switchChain(base)] as const;
expectType<
  Same<
    (typeof switched)[number],
    Effect.Effect<void, Signer.Rejected | Signer.Error, Connection.Connection>
  >
>();
expectType<
  Same<typeof Connection.reconnect, Effect.Effect<Connection.State, never, Connection.Connection>>
>();
expectType<Same<typeof Connection.disconnect, Effect.Effect<void, never, Connection.Connection>>>();

// @ts-expect-error a wallet of the list, not its id
Connection.connect("io.metamask");
// @ts-expect-error a chain id is a number
Connection.switchChain("0x2105");

// --- storage ---------------------------------------------------------------------

// The state is plain data: whatever changes, what is stored follows.
export const persisted = (store: (text: string) => void) =>
  Connection.changes.pipe(
    Stream.runForEach((state) => Effect.sync(() => store(Connection.toJson(state)))),
  );
// In a cookie: written with every state, read from `document.cookie` or from a header.
export const kept = Connection.changes.pipe(
  Stream.runForEach((state) =>
    Effect.sync(() => {
      document.cookie = Connection.toCookie(state, { maxAge: "30 days", secure: true });
    }),
  ),
);
export const onServer = (request: Request) =>
  Connection.layer({ initial: Connection.fromCookie(request.headers.get("cookie")) });
expectType<Same<ReturnType<typeof Connection.toCookie>, string>>();
expectType<
  Same<ReturnType<typeof Connection.fromCookie>, Connection.Disconnected | Connection.Reconnecting>
>();
// @ts-expect-error the page has to read the cookie: it is never HttpOnly
Connection.toCookie({ _tag: "Disconnected" }, { httpOnly: true });
// @ts-expect-error the three values are in lowercase
Connection.toCookie({ _tag: "Disconnected" }, { sameSite: "Strict" });

expectType<Same<ReturnType<typeof Connection.toJson>, string>>();
expectType<
  Same<ReturnType<typeof Connection.fromJson>, Connection.Disconnected | Connection.Reconnecting>
>();

// --- a signer of your own that follows the connection ------------------------------

// The wallet to sign with, and the scope that lasts as long as it is connected.
export const session = Connection.Connection.use((connection) => connection.session);
expectType<
  Same<typeof session, Effect.Effect<Connection.Session, Signer.Error, Connection.Connection>>
>();
