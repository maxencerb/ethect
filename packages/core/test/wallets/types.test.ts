import { describe, expectTypeOf, it } from "@effect/vitest";
import { Duration, Effect, Layer, type Scope, type Stream } from "effect";
import { FetchHttpClient } from "effect/http";
import { base, mainnet } from "../../src/chains.ts";
import {
  type Address,
  type Call,
  Chain,
  Connection,
  type Eip1193,
  Signer,
  Transport,
  Wallets,
} from "../../src/index.ts";
import { MockProvider } from "../../src/testing.ts";

const wallet: Wallets.Wallet = {
  id: "com.example",
  name: "Example",
  provider: Effect.succeed(MockProvider.make([])),
};
const state = Connection.fromJson(undefined) as Connection.State;
const chain: Chain.Chain = Chain.make({
  id: 8453,
  name: "Base",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpc: { http: ["https://mainnet.base.org"] },
});

// The assertions are checked by `vp check`: nothing built here is ever run.
describe("types of Wallets", () => {
  it("is a list and a stream of it, from a service", () => {
    expectTypeOf(Wallets.get).toEqualTypeOf<
      Effect.Effect<ReadonlyArray<Wallets.Wallet>, never, Wallets.Wallets>
    >();
    expectTypeOf(Wallets.changes).toEqualTypeOf<
      Stream.Stream<ReadonlyArray<Wallets.Wallet>, never, Wallets.Wallets>
    >();
  });

  it("comes from layers that need nothing and cannot fail to be built", () => {
    expectTypeOf(Wallets.browser).toEqualTypeOf<Layer.Layer<Wallets.Wallets>>();
    expectTypeOf(Wallets.of([wallet])).toEqualTypeOf<Layer.Layer<Wallets.Wallets>>();
    expectTypeOf(Wallets.all([Wallets.browser, Wallets.of([wallet])])).toEqualTypeOf<
      Layer.Layer<Wallets.Wallets>
    >();
    expectTypeOf(Wallets.all([])).toEqualTypeOf<Layer.Layer<Wallets.Wallets>>();
    // @ts-expect-error a source is a layer of wallets, not a list
    void Wallets.all([wallet]);
    const needy = Wallets.browser as Layer.Layer<Wallets.Wallets, never, Transport.Transport>;
    // what a source needs or fails with is said of the list it is part of
    const failing = Wallets.browser as Layer.Layer<Wallets.Wallets, Signer.Error>;
    expectTypeOf(Wallets.all([Wallets.browser, needy, failing])).toEqualTypeOf<
      Layer.Layer<Wallets.Wallets, Signer.Error, Transport.Transport>
    >();
    const all = Wallets.all([needy, failing]).pipe(
      Wallets.map((wallet) => ({ ...wallet, host: true })),
      Wallets.map(Wallets.revoking),
    );
    expectTypeOf(all).toEqualTypeOf<
      Layer.Layer<Wallets.Wallets, Signer.Error, Transport.Transport>
    >();
  });

  it("holds a provider that is asked for when connecting, and may fail to come", () => {
    expectTypeOf<Wallets.Wallet["provider"]>().toEqualTypeOf<
      Effect.Effect<Eip1193.Provider, Signer.Error>
    >();
    expectTypeOf<Wallets.Wallet["icon"]>().toEqualTypeOf<string | undefined>();
    // @ts-expect-error a wallet has a name to show
    const nameless: Wallets.Wallet = { id: "com.example", provider: wallet.provider };
    void nameless;
  });
});

describe("types of Connection", () => {
  it("needs the wallets of the app, and nothing else", () => {
    expectTypeOf(Connection.layer()).toEqualTypeOf<
      Layer.Layer<Connection.Connection, never, Wallets.Wallets>
    >();
    expectTypeOf(Connection.layer).toBeCallableWith({ initial: state });
    expectTypeOf(Connection.layer).toBeCallableWith({ initial: Connection.fromJson(undefined) });
    expectTypeOf(Connection.layer).toBeCallableWith({ reconnectTimeout: "5 seconds" });
    expectTypeOf(Connection.layer).toBeCallableWith({ reconnectTimeout: 500 });
    // @ts-expect-error what storage held is read with `Connection.fromJson` first
    void Connection.layer({ initial: '{"v":1}' });
  });

  it("is a state that tells its four cases apart by `_tag`", () => {
    expectTypeOf(Connection.get).toEqualTypeOf<
      Effect.Effect<Connection.State, never, Connection.Connection>
    >();
    expectTypeOf(Connection.changes).toEqualTypeOf<
      Stream.Stream<Connection.State, never, Connection.Connection>
    >();
    expectTypeOf<Connection.State["_tag"]>().toEqualTypeOf<
      "Disconnected" | "Connecting" | "Reconnecting" | "Connected"
    >();
    if (state._tag === "Connected") {
      // a connection has an account: the first needs no check
      expectTypeOf(state.accounts[0]).toEqualTypeOf<Address.Address>();
      expectTypeOf(state.chainId).toEqualTypeOf<number>();
    }
    if (state._tag === "Reconnecting") {
      // what storage held may have none
      expectTypeOf(state.accounts[0]).toEqualTypeOf<Address.Address | undefined>();
    }
    if (state._tag === "Connecting") {
      expectTypeOf(state).toEqualTypeOf<Connection.Connecting>();
      // @ts-expect-error a wallet that is being asked has given no account yet
      void state.accounts;
      // the account to go on showing, when it takes the place of a wallet
      expectTypeOf(state.replaces?.accounts[0]).toEqualTypeOf<Address.Address | undefined>();
    }
  });

  it("connects with a refusal and a failure as values, and reconnects without any", () => {
    expectTypeOf(Connection.connect(wallet)).toEqualTypeOf<
      Effect.Effect<Connection.Connected, Signer.Rejected | Signer.Error, Connection.Connection>
    >();
    expectTypeOf(Connection.reconnect).toEqualTypeOf<
      Effect.Effect<Connection.State, never, Connection.Connection>
    >();
    expectTypeOf(Connection.cancel).toEqualTypeOf<
      Effect.Effect<void, never, Connection.Connection>
    >();
    expectTypeOf(Connection.disconnect).toEqualTypeOf<
      Effect.Effect<void, never, Connection.Connection>
    >();
    // @ts-expect-error a wallet of the list, not its id
    void Connection.connect("io.metamask");
  });

  it("shows a token, and says no more than that the wallet took it", () => {
    const address = "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48" as Address.Address;
    expectTypeOf(Connection.watchAsset({ type: "ERC20", options: { address } })).toEqualTypeOf<
      Effect.Effect<void, Signer.Rejected | Signer.Error, Connection.Connection>
    >();
    // @ts-expect-error a token has an address
    void Connection.watchAsset({ type: "ERC20", options: { symbol: "USDC" } });
    // @ts-expect-error decimals are a number
    void Connection.watchAsset({ type: "ERC20", options: { address, decimals: 6n } });
  });

  it("switches to a chain given as an id, or as what a wallet needs to add it", () => {
    expectTypeOf(Connection.switchChain(8453)).toEqualTypeOf<
      Effect.Effect<void, Signer.Rejected | Signer.Error, Connection.Connection>
    >();
    expectTypeOf(Connection.switchChain(chain)).toEqualTypeOf<
      ReturnType<typeof Connection.switchChain>
    >();
    // @ts-expect-error a chain id is a number
    void Connection.switchChain("0x2105");
    // @ts-expect-error a chain to offer has a currency and a node
    void Connection.switchChain({ id: 8453, name: "Base" });
  });

  it("stores any state as text, and reads back only what can be rendered from", () => {
    expectTypeOf(Connection.toJson).toEqualTypeOf<(state: Connection.State) => string>();
    expectTypeOf(Connection.fromJson).toEqualTypeOf<
      (text: string | null | undefined) => Connection.Disconnected | Connection.Reconnecting
    >();
    expectTypeOf(Connection.fromJson("")).toExtend<Connection.State>();
  });

  it("writes the state as a cookie, and reads it from the text of cookies or from none", () => {
    expectTypeOf(Connection.toCookie(state)).toEqualTypeOf<string>();
    const options: Connection.CookieOptions = { name: "wallet", partitioned: true };
    void Connection.toCookie(state, options);
    void Connection.remembered({ ...options, reconnectTimeout: "5 seconds" });
    expectTypeOf(Connection.fromCookie("")).toEqualTypeOf<
      Connection.Disconnected | Connection.Reconnecting
    >();
    // a header that is absent, as `Headers.get` and a framework give it
    expectTypeOf(Connection.fromCookie).toBeCallableWith(null);
    expectTypeOf(Connection.fromCookie).toBeCallableWith(undefined);
    expectTypeOf(Connection.fromCookie).toBeCallableWith(new Headers().get("cookie"));
    expectTypeOf(Connection.fromCookie).toBeCallableWith("", { name: "wallet" });
    expectTypeOf(Connection.layer).toBeCallableWith({ initial: Connection.fromCookie(null) });
    expectTypeOf(Connection.toCookie).toBeCallableWith(state, {});
    expectTypeOf(Connection.toCookie).toBeCallableWith(state, {
      name: "wallet",
      maxAge: "30 days",
      path: "/app",
      domain: "example.com",
      secure: true,
      sameSite: "strict",
    });
    expectTypeOf(Connection.toCookie).toBeCallableWith(state, { maxAge: Duration.weeks(2) });
    expectTypeOf(Connection.toCookie).toBeCallableWith(state, { maxAge: 86_400_000 });
    // one name for both: what is written under it is read under it
    const cookie = { name: "wallet", secure: true };
    void Connection.fromCookie(Connection.toCookie(state, cookie), cookie);
    // @ts-expect-error the page has to read the cookie: it is never HttpOnly
    void Connection.toCookie(state, { httpOnly: true });
    // @ts-expect-error the three values are in lowercase
    void Connection.toCookie(state, { sameSite: "None" });
    // @ts-expect-error a lifetime is a duration, as Effect writes one
    void Connection.toCookie(state, { maxAge: "a month" });
    // @ts-expect-error the cookies are text: the headers themselves are not
    void Connection.fromCookie(new Headers());
  });

  it("says which wallet to sign with, for as long as it is connected", () => {
    expectTypeOf<Connection.Connection["Service"]["session"]>().toEqualTypeOf<
      Effect.Effect<Connection.Session, Signer.Error>
    >();
    // and as a function of the module, like the other members of the service
    expectTypeOf(Connection.session).toEqualTypeOf<
      Effect.Effect<Connection.Session, Signer.Error, Connection.Connection>
    >();
    expectTypeOf<Connection.Session>().toEqualTypeOf<{
      readonly provider: Eip1193.Provider;
      readonly scope: Scope.Scope;
    }>();
  });
});

describe("types of Signer.connected", () => {
  it("is a signer that needs the connection, and cannot fail to be built", () => {
    expectTypeOf(Signer.connected()).toEqualTypeOf<
      Layer.Layer<Signer.Signer | Signer.Sender, never, Connection.Connection>
    >();
    expectTypeOf(Signer.connected).toBeCallableWith({ onWrongChain: "switch" });
    expectTypeOf(Signer.connected).toBeCallableWith({ onWrongChain: "fail" });
    expectTypeOf(Signer.connected).toBeCallableWith({});
    // the options of `Signer.wallet`, which it signs through
    expectTypeOf<Parameters<typeof Signer.connected>[0]>().toEqualTypeOf<
      Parameters<typeof Signer.wallet>[1]
    >();
    // @ts-expect-error a wallet switches or fails: it does not ignore the chain
    void Signer.connected({ onWrongChain: "ignore" });
    // @ts-expect-error the wallet is the connected one: no provider is given
    void Signer.connected(MockProvider.make([]));
  });

  it("makes the layers of an app, read from the bottom up", () => {
    const App = (cookie: string | undefined) =>
      Signer.connected({ onWrongChain: "switch" }).pipe(
        Layer.provideMerge(Connection.layer({ initial: Connection.fromJson(cookie) })),
        Layer.provideMerge(Wallets.browser),
        Layer.provideMerge(
          Transport.chains([
            mainnet.pipe(Transport.http("https://mainnet.example")),
            base.pipe(Transport.http("https://base.example")),
          ]),
        ),
        Layer.provide(FetchHttpClient.layer),
      );
    expectTypeOf(App).returns.toEqualTypeOf<
      Layer.Layer<
        | Signer.Signer
        | Signer.Sender
        | Connection.Connection
        | Wallets.Wallets
        | Transport.Chains
        | Call.Reader
      >
    >();
    // without the connection it follows, it is not built
    expectTypeOf<
      Layer.Services<ReturnType<typeof Signer.connected>>
    >().toEqualTypeOf<Connection.Connection>();
  });
});
