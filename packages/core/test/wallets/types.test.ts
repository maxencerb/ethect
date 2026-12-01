import { describe, expectTypeOf, it } from "@effect/vitest";
import { Effect, Layer, type Scope, type Stream } from "effect";
import type { HttpClient } from "effect/http";
import {
  type Address,
  type Chain,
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
const chain: Chain.Chain = {
  id: 8453,
  name: "Base",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: ["https://mainnet.base.org"],
};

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
    expectTypeOf(Wallets.all(Wallets.browser, Wallets.of([wallet]))).toEqualTypeOf<
      Layer.Layer<Wallets.Wallets>
    >();
    expectTypeOf(Wallets.all()).toEqualTypeOf<Layer.Layer<Wallets.Wallets>>();
    // @ts-expect-error a source is a layer of wallets, not a list
    void Wallets.all([wallet]);
    const needy = Wallets.browser as Layer.Layer<Wallets.Wallets, never, Transport.Transport>;
    // @ts-expect-error a source that needs something has to be given it first
    void Wallets.all(needy);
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

  it("is a state that tells its four cases apart by `status`", () => {
    expectTypeOf(Connection.get).toEqualTypeOf<
      Effect.Effect<Connection.State, never, Connection.Connection>
    >();
    expectTypeOf(Connection.changes).toEqualTypeOf<
      Stream.Stream<Connection.State, never, Connection.Connection>
    >();
    expectTypeOf<Connection.State["status"]>().toEqualTypeOf<
      "disconnected" | "connecting" | "reconnecting" | "connected"
    >();
    if (state.status === "connected") {
      // a connection has an account: the first needs no check
      expectTypeOf(state.accounts[0]).toEqualTypeOf<Address.Address>();
      expectTypeOf(state.chainId).toEqualTypeOf<number>();
    }
    if (state.status === "reconnecting") {
      // what storage held may have none
      expectTypeOf(state.accounts[0]).toEqualTypeOf<Address.Address | undefined>();
    }
    if (state.status === "connecting") {
      expectTypeOf(state).toEqualTypeOf<Connection.Connecting>();
      // @ts-expect-error a wallet that is being asked has given no account yet
      void state.accounts;
    }
  });

  it("connects with a refusal and a failure as values, and reconnects without any", () => {
    expectTypeOf(Connection.connect(wallet)).toEqualTypeOf<
      Effect.Effect<Connection.Connected, Signer.Rejected | Signer.Error, Connection.Connection>
    >();
    expectTypeOf(Connection.reconnect).toEqualTypeOf<
      Effect.Effect<Connection.State, never, Connection.Connection>
    >();
    expectTypeOf(Connection.disconnect).toEqualTypeOf<
      Effect.Effect<void, never, Connection.Connection>
    >();
    // @ts-expect-error a wallet of the list, not its id
    void Connection.connect("io.metamask");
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
      (text: string | undefined) => Connection.Disconnected | Connection.Reconnecting
    >();
    expectTypeOf(Connection.fromJson("")).toExtend<Connection.State>();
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
      Layer.Layer<Signer.Signer, never, Connection.Connection>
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
          Transport.chains({
            1: Transport.http("https://mainnet.example"),
            8453: Transport.http("https://base.example"),
          }),
        ),
      );
    expectTypeOf(App).returns.toEqualTypeOf<
      Layer.Layer<
        Signer.Signer | Connection.Connection | Wallets.Wallets | Transport.Chains,
        never,
        HttpClient.HttpClient
      >
    >();
    // without the connection it follows, it is not built
    expectTypeOf<
      Layer.Services<ReturnType<typeof Signer.connected>>
    >().toEqualTypeOf<Connection.Connection>();
  });
});
