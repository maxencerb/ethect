import { describe, expectTypeOf, it } from "@effect/vitest";
import { Effect, Layer, Redacted, Schema, type Stream } from "effect";
import type { HttpClient } from "effect/http";
import type { Socket } from "effect/socket";
import { base, mainnet } from "../src/chains.ts";
import {
  Abi,
  Address,
  type CodecError,
  type Hash,
  Quantity,
  type RpcError,
  Signer,
  Transport,
  type TransportError,
} from "../src/index.ts";
import {
  type Authorization,
  type Block,
  Eth,
  type Log,
  Method,
  type PermissionGrant,
  type SubAccount,
  Subscription,
  type Transaction,
} from "../src/rpc.ts";

type Failure = RpcError.RpcError | TransportError.TransportError | CodecError.CodecError;
const address = Address.zero;

// The assertions are checked by `vp check`: the effects built here are never run.
describe("types", () => {
  it("a method is a function from its params to an effect of its result", () => {
    expectTypeOf(Eth.getBalance).toBeCallableWith(address);
    expectTypeOf(Eth.getBalance).toBeCallableWith(address, 1n);
    expectTypeOf(Eth.getBalance).toBeCallableWith(address, { blockHash: "0x" });
    expectTypeOf(Eth.getBalance(address)).toEqualTypeOf<
      Effect.Effect<bigint, Failure, Transport.Transport>
    >();
    expectTypeOf(Eth.chainId).toBeCallableWith();
    expectTypeOf(Eth.chainId()).toEqualTypeOf<
      Effect.Effect<number, Failure, Transport.Transport>
    >();
    expectTypeOf(Eth.getBalance.method).toEqualTypeOf<"eth_getBalance">();
  });

  it("a method refuses params of the wrong type", () => {
    // @ts-expect-error a plain string is not a validated address
    void Eth.getBalance("0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed");
    // @ts-expect-error a block is a number, a tag or a hash object
    void Eth.getBalance(address, "newest");
    // @ts-expect-error quantities are bigints
    void Eth.call({ to: address, value: 1 });
  });

  it("an overloaded method's result follows its params", () => {
    expectTypeOf(Eth.getBlockByNumber("latest", false)).toEqualTypeOf<
      Effect.Effect<Block.Block | null, Failure, Transport.Transport>
    >();
    expectTypeOf(Eth.getBlockByNumber(1n, true)).toEqualTypeOf<
      Effect.Effect<Block.Full | null, Failure, Transport.Transport>
    >();
    // a boolean only known as the program runs gives either
    expectTypeOf(Eth.getBlockByNumber(1n, true as boolean)).toEqualTypeOf<
      Effect.Effect<Block.Any | null, Failure, Transport.Transport>
    >();
    expectTypeOf<Block.Full["transactions"]>().toEqualTypeOf<
      ReadonlyArray<Transaction.Transaction>
    >();
    expectTypeOf<Block.Block["transactions"]>().toEqualTypeOf<ReadonlyArray<Hash.Hash>>();
  });

  it("what a pending block lacks is null, and what only some nodes send is optional", () => {
    expectTypeOf<Block.Block["miner"]>().toEqualTypeOf<Address.Address | null>();
    expectTypeOf<Block.Block["hash"]>().toEqualTypeOf<Hash.Hash | null>();
    expectTypeOf<Block.Header>().toHaveProperty("slotNumber").toEqualTypeOf<bigint | undefined>();
  });

  it("the entries of a list have a name of their own", () => {
    expectTypeOf<Authorization.List>().toEqualTypeOf<ReadonlyArray<Authorization.Authorization>>();
    expectTypeOf<PermissionGrant.PermissionGrant["grantedPermissions"]>().toEqualTypeOf<
      ReadonlyArray<PermissionGrant.Permission>
    >();
    expectTypeOf<SubAccount.Key["type"]>().toEqualTypeOf<
      "address" | "p256" | "webcrypto-p256" | "webauthn-p256"
    >();
  });

  it("a transaction is narrowed by its type", () => {
    const fee = (transaction: Transaction.Transaction) =>
      transaction.type === "eip1559" ? transaction.maxFeePerGas : undefined;
    expectTypeOf(fee).returns.toEqualTypeOf<bigint | undefined>();
  });

  it("a subscription is a stream that needs a transport that can push", () => {
    expectTypeOf(Eth.subscribe.newHeads()).toEqualTypeOf<
      Stream.Stream<Block.Header, Failure, Transport.Subscriptions>
    >();
    expectTypeOf(Eth.subscribe.logs({ address })).toEqualTypeOf<
      Stream.Stream<Log.Log, Failure, Transport.Subscriptions>
    >();
    expectTypeOf(Eth.subscribe.newPendingTransactions()).toEqualTypeOf<
      Stream.Stream<Hash.Hash, Failure, Transport.Subscriptions>
    >();
    expectTypeOf(Eth.subscribe.newPendingTransactions(true)).toEqualTypeOf<
      Stream.Stream<Transaction.Transaction, Failure, Transport.Subscriptions>
    >();
  });

  it("each transport says what it can do and asks for its platform piece", () => {
    type Pushing = Transport.Transport | Transport.Subscriptions;
    expectTypeOf(Transport.http("http://localhost:8545")).toEqualTypeOf<
      Transport.Connector<HttpClient.HttpClient>
    >();
    expectTypeOf(Transport.webSocket("ws://localhost:8545")).toEqualTypeOf<
      Transport.Connector<Socket.WebSocketConstructor, Pushing>
    >();
    expectTypeOf(Transport.ipc()).toEqualTypeOf<Transport.Connector<Socket.Socket, Pushing>>();
    // given a chain, it is the layer of that chain
    expectTypeOf(
      Transport.layer(mainnet.pipe(Transport.http("http://localhost:8545"))),
    ).toEqualTypeOf<
      Layer.Layer<Transport.Transport, Transport.UnknownChain, HttpClient.HttpClient>
    >();
    expectTypeOf(
      Transport.layer(mainnet.pipe(Transport.webSocket("ws://localhost:8545"))),
    ).toEqualTypeOf<Layer.Layer<Pushing, Transport.UnknownChain, Socket.WebSocketConstructor>>();
    expectTypeOf(Transport.layer(mainnet.pipe(Transport.ipc()))).toEqualTypeOf<
      Layer.Layer<Pushing, Transport.UnknownChain, Socket.Socket>
    >();
    expectTypeOf(Transport.subscriptionsOver).returns.toEqualTypeOf<
      Transport.Subscriptions["Service"]
    >();
  });

  it("several transports as one need what their members need, and push when one of them does", () => {
    type Pushing = Transport.Transport | Transport.Subscriptions;
    const http = Transport.http("http://localhost:8545");
    const webSocket = Transport.webSocket("ws://localhost:8545");
    const ipc = Transport.ipc();

    expectTypeOf(Transport.fallback([http, http])).toEqualTypeOf<
      Transport.Connector<HttpClient.HttpClient>
    >();
    expectTypeOf(Transport.fallback([http, webSocket], { cooldown: "5 seconds" })).toEqualTypeOf<
      Transport.Connector<HttpClient.HttpClient | Socket.WebSocketConstructor, Pushing>
    >();
    expectTypeOf(
      Transport.weighted([
        [http, 3],
        [ipc, 1],
      ]),
    ).toEqualTypeOf<Transport.Connector<HttpClient.HttpClient | Socket.Socket, Pushing>>();
    const routed = Transport.custom([http, webSocket, ipc], (request, members) => {
      expectTypeOf(request).toEqualTypeOf<Transport.Request>();
      // one member for each transport of the list, in its order
      expectTypeOf(members).toEqualTypeOf<
        readonly [Transport.Member, Transport.Member, Transport.Member]
      >();
      return members[0].request(request);
    });
    expectTypeOf(routed).toEqualTypeOf<
      Transport.Connector<
        HttpClient.HttpClient | Socket.WebSocketConstructor | Socket.Socket,
        Pushing
      >
    >();
    // one is a member of another, and the whole is given a chain like any transport
    const nested = Transport.fallback([routed, Transport.fallback([http, http])]);
    expectTypeOf(Transport.layer(base.pipe(nested))).toEqualTypeOf<
      Layer.Layer<
        Pushing,
        Transport.UnknownChain,
        HttpClient.HttpClient | Socket.WebSocketConstructor | Socket.Socket
      >
    >();

    expectTypeOf<Transport.Member>().toEqualTypeOf<{
      readonly index: number;
      readonly name: string;
      readonly request: (request: Transport.Request) => Effect.Effect<unknown, Transport.Error>;
    }>();
    expectTypeOf<Transport.Request>().toEqualTypeOf<{
      readonly method: string;
      // as a request has them: a list, or named
      readonly params: ReadonlyArray<unknown> | { readonly [name: string]: unknown };
    }>();
    expectTypeOf(Transport.isNodeFailure).toEqualTypeOf<Transport.When>();
    expectTypeOf<Transport.When>().toEqualTypeOf<(error: Transport.Error) => boolean>();

    // never called: each is written only to say that it does not compile
    const refused = () => {
      // @ts-expect-error a transport alone is no layer: nothing says its chain
      void Layer.provide(Layer.empty, http);
      // @ts-expect-error each member of `weighted` comes with its weight
      Transport.weighted([http, webSocket]);
      // @ts-expect-error a route answers with what a member answers, or with a failure of a node
      Transport.custom([http], () => Effect.fail("lost"));
      // @ts-expect-error a member is a transport, and a chain is none
      Transport.fallback([http, mainnet]);
    };
    expectTypeOf(refused).toBeFunction();
  });

  it("a method defined by a user is typed from its schemas", () => {
    const getNonce = Method.make()(
      "eth_getTransactionCount",
      [Quantity.schema],
      Quantity.numberSchema,
    );
    expectTypeOf(getNonce).toBeCallableWith(1n);
    expectTypeOf(getNonce(1n)).toEqualTypeOf<Effect.Effect<number, Failure, Transport.Transport>>();
  });

  it("names leave the arguments of a definition as its schemas type them", () => {
    const block = Schema.optionalKey(Quantity.schema);
    const getNonce = Method.make<[address: unknown, block?: unknown]>()(
      "eth_getTransactionCount",
      [Address.wireSchema, block],
      Quantity.numberSchema,
    );
    expectTypeOf(getNonce).parameters.toEqualTypeOf<[Address.Address, bigint?]>();
    const ticks = Subscription.make<[every?: unknown]>()("ticks", [block], Quantity.schema);
    expectTypeOf(ticks).parameters.toEqualTypeOf<[bigint?]>();
    const pair = Schema.Struct({ pair: Schema.String });
    const getQuote = Method.makeByName<[request: unknown]>()("acme_getQuote", pair, Schema.Null);
    expectTypeOf(getQuote).parameters.toEqualTypeOf<[{ readonly pair: string }]>();
  });

  it("names that are not those of the params are refused", () => {
    const block = Schema.optionalKey(Quantity.schema);
    const params = [Address.wireSchema, block] as const;
    // @ts-expect-error a param has no name
    Method.make<[address: unknown]>()("named", params, Schema.Null);
    // @ts-expect-error a name has no param
    Method.make<[address: unknown, block?: unknown, tag?: unknown]>()("named", params, Schema.Null);
    // @ts-expect-error an optional param under a required name
    Method.make<[address: unknown, block: unknown]>()("named", params, Schema.Null);
    // @ts-expect-error a required param under an optional name
    Method.make<[address?: unknown, block?: unknown]>()("named", params, Schema.Null);
    // @ts-expect-error nor in a subscription
    Subscription.make<[every: unknown]>()("ticks", [block], Quantity.schema);
    // @ts-expect-error params sent by name are one object, under one name
    Method.makeByName<[pair: unknown, depth: unknown]>()("named", Schema.Struct({}), Schema.Null);
  });
});

// What the examples of `packages/type-tests/src/design.ts` do not say.
describe("types of the main APIs", () => {
  it("several chains need what their transports need, and provide no transport", () => {
    const chains = Transport.chains([
      mainnet.pipe(Transport.http("https://mainnet.example")),
      base.pipe(Transport.webSocket("wss://base.example")),
    ]);
    expectTypeOf(chains).toEqualTypeOf<
      Layer.Layer<Transport.Chains, never, HttpClient.HttpClient | Socket.WebSocketConstructor>
    >();
  });

  it("what is on a chain needs the chains in place of a transport", () => {
    expectTypeOf(Eth.chainId().pipe(Transport.on(8453))).toEqualTypeOf<
      Effect.Effect<number, Failure | Transport.UnknownChain, Transport.Chains>
    >();
    expectTypeOf(Eth.subscribe.newHeads().pipe(Transport.on(8453))).toEqualTypeOf<
      Stream.Stream<
        Block.Header,
        Failure | Transport.UnknownChain,
        Transport.Subscriptions | Transport.Chains
      >
    >();
    expectTypeOf(Transport.chainId).toEqualTypeOf<
      Effect.Effect<number, Transport.Error, Transport.Transport>
    >();
  });

  it("a URL is a string, or a secret", () => {
    const keyed = Redacted.make("https://rpc.example/v1/a-key");
    expectTypeOf(Transport.http).toBeCallableWith(keyed);
    expectTypeOf(Transport.webSocket).toBeCallableWith(keyed);
    expectTypeOf<Transport.Url>().toEqualTypeOf<string | Redacted.Redacted<string>>();
  });

  it("a key is a secret, and nothing else", () => {
    expectTypeOf(Signer.privateKey).toBeCallableWith(Redacted.make("0x01"));
    // @ts-expect-error a private key is never a plain string
    expectTypeOf(Signer.privateKey).toBeCallableWith("0x01");
  });

  it("a struct as a class is a type, and a class to extend", () => {
    // never called: the definers are not built yet
    const define = () =>
      class Position extends Abi.Class<Position>("Position")({ shares: Abi.uint256 }) {
        get isEmpty() {
          return this.shares === 0n;
        }
      };
    type Position = InstanceType<ReturnType<typeof define>>;
    expectTypeOf<Position["shares"]>().toEqualTypeOf<bigint>();
    expectTypeOf<Position["isEmpty"]>().toEqualTypeOf<boolean>();
    expectTypeOf<ReturnType<typeof define>>().toExtend<Abi.Type<Position>>();
  });
});
