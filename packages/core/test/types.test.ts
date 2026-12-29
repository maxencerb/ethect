import { describe, expectTypeOf, it } from "@effect/vitest";
import {
  Config,
  Context,
  type Duration,
  Effect,
  Layer,
  type Metric,
  Redacted,
  Schema,
  type Scope,
  Semaphore,
  Stream,
} from "effect";
import { flow } from "effect/Function";
import { FetchHttpClient, type HttpClient } from "effect/http";
import type { Socket } from "effect/socket";
import { base, mainnet, sepolia } from "../src/chains.ts";
import {
  Abi,
  Address,
  type Call,
  type Chain,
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

class Stamp extends Context.Service<Stamp, { readonly at: number }>()("test/Stamp") {}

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
    // hashes when it is not told, and either for a flag that may not be there
    expectTypeOf(Eth.getBlockByNumber("latest")).toEqualTypeOf<
      Effect.Effect<Block.Block | null, Failure, Transport.Transport>
    >();
    expectTypeOf(Eth.getBlockByNumber("latest", true as boolean | undefined)).toEqualTypeOf<
      Effect.Effect<Block.Any | null, Failure, Transport.Transport>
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

  it("each transport says what it can do, and what it asks for", () => {
    type Pushing = Transport.Transport | Transport.Subscriptions;
    expectTypeOf(Transport.webSocket("ws://localhost:8545")).toEqualTypeOf<
      Transport.Connector<Socket.WebSocketConstructor, Pushing>
    >();
    expectTypeOf(Transport.httpConfig(Config.Redacted("RPC_URL"))).toEqualTypeOf<
      Transport.Connector<HttpClient.HttpClient>
    >();
    expectTypeOf(Transport.webSocketConfig(Config.String("WS_URL"))).toEqualTypeOf<
      Transport.Connector<Socket.WebSocketConstructor, Pushing>
    >();
    // with no URL, the node is the one that the chain names
    expectTypeOf(Transport.http()).toEqualTypeOf<Transport.Connector<HttpClient.HttpClient>>();
    expectTypeOf(Transport.webSocket()).toEqualTypeOf<
      Transport.Connector<Socket.WebSocketConstructor, Pushing>
    >();
    expectTypeOf(Transport.http("http://localhost:8545")).toEqualTypeOf<
      Transport.Connector<HttpClient.HttpClient>
    >();
    expectTypeOf(Transport.ipc()).toEqualTypeOf<Transport.Connector<Socket.Socket, Pushing>>();
    // given a chain, it is the layer of that chain, as the one of a list, with the reader
    expectTypeOf(
      Transport.layer(mainnet.pipe(Transport.webSocket("ws://localhost:8545"))),
    ).toEqualTypeOf<
      Layer.Layer<
        Pushing | Transport.Chains | Call.Reader,
        Transport.UnknownChain,
        Socket.WebSocketConstructor
      >
    >();
    expectTypeOf(
      Transport.layer(mainnet.pipe(Transport.http("http://localhost:8545"))),
    ).toEqualTypeOf<
      Layer.Layer<
        Transport.Transport | Transport.Chains | Call.Reader,
        Transport.UnknownChain,
        HttpClient.HttpClient
      >
    >();
    expectTypeOf(Transport.layer(mainnet.pipe(Transport.ipc()))).toEqualTypeOf<
      Layer.Layer<Pushing | Transport.Chains | Call.Reader, Transport.UnknownChain, Socket.Socket>
    >();
    expectTypeOf(Transport.layer(mainnet.pipe(Transport.http()))).toEqualTypeOf<
      Layer.Layer<
        Transport.Transport | Transport.Chains | Call.Reader,
        Transport.UnknownChain,
        HttpClient.HttpClient
      >
    >();
    expectTypeOf(Transport.subscriptionsOver).returns.toEqualTypeOf<
      Transport.Subscriptions["Service"]
    >();
  });

  it("a condition gives what both of its sides give, and needs what either needs", () => {
    const url = undefined as string | undefined;
    const maybe = url
      ? mainnet.pipe(Transport.webSocket(url))
      : mainnet.pipe(Transport.http("http://localhost:8545"));
    type Given<Provided> = Layer.Layer<
      Provided,
      Transport.UnknownChain,
      HttpClient.HttpClient | Socket.WebSocketConstructor
    >;
    // with no URL, nothing pushes
    expectTypeOf(Transport.bare(maybe)).toEqualTypeOf<Given<Transport.Transport>>();
    expectTypeOf(Transport.layer(maybe)).toEqualTypeOf<
      Given<Transport.Transport | Transport.Chains | Call.Reader>
    >();
    expectTypeOf(Transport.layer(maybe.pipe(Transport.measured))).toEqualTypeOf<
      Given<Transport.Transport | Transport.Chains | Call.Reader>
    >();
    // two that push, whichever is taken
    const either = url ? mainnet.pipe(Transport.webSocket(url)) : mainnet.pipe(Transport.ipc());
    expectTypeOf(Transport.bare(either)).toEqualTypeOf<
      Layer.Layer<
        Transport.Transport | Transport.Subscriptions,
        Transport.UnknownChain,
        Socket.Socket | Socket.WebSocketConstructor
      >
    >();
    // and so for a member of several
    const http = Transport.http("http://localhost:8545");
    const member = url ? Transport.webSocket(url) : http;
    expectTypeOf(Transport.fallback([http, member])).toEqualTypeOf<
      Transport.Connector<HttpClient.HttpClient | Socket.WebSocketConstructor>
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
    const routed = Transport.routed([http, webSocket, ipc], (request, members) => {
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
        Pushing | Transport.Chains | Call.Reader,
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
    expectTypeOf(Transport.isNodeFailure).toEqualTypeOf<(error: Transport.Error) => boolean>();

    // never called: each is written only to say that it does not compile
    const refused = () => {
      // @ts-expect-error a transport alone is no layer: nothing says its chain
      void Layer.provide(Layer.empty, http);
      // @ts-expect-error each member of `weighted` comes with its weight
      Transport.weighted([http, webSocket]);
      // @ts-expect-error a route answers with what a member answers, or with a failure of a node
      Transport.routed([http], () => Effect.fail("lost"));
      // @ts-expect-error a member is a transport, and a chain is none
      Transport.fallback([http, mainnet]);
    };
    expectTypeOf(refused).toBeFunction();
  });

  it("a wrap needs what its `init` and its function need, and pushes when its transport does", () => {
    type Pushing = Transport.Transport | Transport.Subscriptions;
    type Of<Provided, R> = Layer.Layer<Provided, Transport.UnknownChain, R>;
    class Audit extends Context.Service<
      Audit,
      { readonly note: (line: string) => Effect.Effect<void> }
    >()("test/Audit") {}
    class Budget extends Context.Service<Budget, { readonly permits: number }>()("test/Budget") {}
    const http = Transport.http("http://localhost:8545");
    const webSocket = Transport.webSocket("ws://localhost:8545");

    // without `init`, the model is `undefined`
    const logged = Transport.wrap({
      request: (request, next, self) => {
        expectTypeOf(request).toEqualTypeOf<Transport.Request>();
        expectTypeOf(next).toEqualTypeOf<
          (request: Transport.Request) => Effect.Effect<unknown, Transport.Error>
        >();
        expectTypeOf(self).toEqualTypeOf<Transport.Self<undefined>>();
        return next(request);
      },
    });
    expectTypeOf(logged).toEqualTypeOf<Transport.Wrap>();
    expectTypeOf(Transport.measured).toEqualTypeOf<Transport.Wrap>();

    // what `init` gives is the model of `request`
    const limited = Transport.wrap({
      init: () => Semaphore.make(8),
      request: (request, next, { model }) => {
        expectTypeOf(model).toEqualTypeOf<Semaphore.Semaphore>();
        return model.withPermits(1)(next(request));
      },
    });
    expectTypeOf(limited).toEqualTypeOf<Transport.Wrap>();
    // written as a call that takes a function, with no argument
    Transport.wrap({
      init: () => Effect.map(Semaphore.make(8), (permits) => ({ permits, sent: 0 })),
      request: (request, next, { model }) => {
        expectTypeOf(model).toEqualTypeOf<{ permits: Semaphore.Semaphore; sent: number }>();
        return model.permits.withPermits(1)(next(request));
      },
    });
    // and with where the wrap is, which `init` is told
    Transport.wrap({
      init: (where) => {
        expectTypeOf(where).toEqualTypeOf<{
          readonly chain: Chain.Chain;
          readonly transport: string;
        }>();
        return Effect.succeed(where.chain.id);
      },
      request: (request, next) => next(request),
    });
    Transport.wrap({
      init: ({ chain, transport }) =>
        Effect.map(Semaphore.make(8), (permits) => ({
          permits,
          label: `${chain.name} ${transport}`,
        })),
      request: (request, next, { model }) => {
        expectTypeOf(model).toEqualTypeOf<{ permits: Semaphore.Semaphore; label: string }>();
        return model.permits.withPermits(1)(next(request));
      },
    });

    // The scope of the layer is given to `init`: the layer does not need it. What else `init`
    // needs, and what `request` needs, the layer needs.
    const audited = Transport.wrap({
      init: () =>
        Effect.gen(function* () {
          const { permits } = yield* Budget;
          yield* Effect.forkScoped(Effect.never);
          yield* Effect.addFinalizer(() => Effect.void);
          return permits;
        }),
      request: (request, next, { model }) => {
        expectTypeOf(model).toEqualTypeOf<number>();
        return Audit.use((audit) => audit.note(request.method)).pipe(Effect.andThen(next(request)));
      },
    });
    expectTypeOf(audited).toEqualTypeOf<Transport.Wrap<Audit | Budget>>();
    expectTypeOf(Transport.layer(base.pipe(http, audited))).toEqualTypeOf<
      Of<
        Transport.Transport | Transport.Chains | Call.Reader,
        HttpClient.HttpClient | Audit | Budget
      >
    >();
    expectTypeOf(Transport.layer(base.pipe(http, audited))).not.toEqualTypeOf<
      Of<Transport.Transport, HttpClient.HttpClient | Audit | Budget | Scope.Scope>
    >();

    // it keeps what its transport can do: one that does not push still does not
    expectTypeOf(Transport.layer(base.pipe(webSocket, audited))).toEqualTypeOf<
      Of<Pushing | Transport.Chains | Call.Reader, Socket.WebSocketConstructor | Audit | Budget>
    >();
    expectTypeOf(Transport.layer(mainnet.pipe(Transport.http(), logged))).toEqualTypeOf<
      Of<Transport.Transport | Transport.Chains | Call.Reader, HttpClient.HttpClient>
    >();
    // one after another, and around several transports as one
    expectTypeOf(
      Transport.layer(base.pipe(Transport.fallback([http, webSocket]), limited, audited)),
    ).toEqualTypeOf<
      Of<
        Pushing | Transport.Chains | Call.Reader,
        HttpClient.HttpClient | Socket.WebSocketConstructor | Audit | Budget
      >
    >();
    // as a member, it is composed with its transport
    const member = flow(webSocket, audited);
    expectTypeOf(member).toEqualTypeOf<
      (
        chain: Chain.Chain,
      ) => Transport.Connected<Socket.WebSocketConstructor | Audit | Budget, Pushing>
    >();
    expectTypeOf(Transport.fallback([member, http])).toEqualTypeOf<
      Transport.Connector<
        Socket.WebSocketConstructor | Audit | Budget | HttpClient.HttpClient,
        Pushing
      >
    >();
    // over a list of chains, each chain is wrapped where it is written
    expectTypeOf(
      Transport.chains([mainnet.pipe(Transport.http(), logged), base.pipe(webSocket, audited)]),
    ).toEqualTypeOf<
      Layer.Layer<
        Transport.Chains | Call.Reader,
        never,
        HttpClient.HttpClient | Socket.WebSocketConstructor | Audit | Budget
      >
    >();

    expectTypeOf<Transport.Self<number>>().toEqualTypeOf<{
      readonly chain: Chain.Chain;
      readonly transport: string;
      readonly model: number;
    }>();

    // never called: each is written only to say that it does not compile
    const refused = () => {
      Transport.wrap({
        // @ts-expect-error a wrap answers, or fails as a node fails
        request: () => Effect.fail("lost"),
      });
      Transport.wrap({
        // @ts-expect-error the model is made, and cannot fail to be
        init: () => Effect.fail("no model"),
        request: (request, next) => next(request),
      });
      // @ts-expect-error a wrap of requests says what it does with a request
      Transport.wrap({ init: () => Effect.succeed(1) });
      Transport.wrap({
        request: (request, next) => next(request),
        // @ts-expect-error what a transport pushes has a wrap of its own
        subscribe: (params: ReadonlyArray<unknown>) => Stream.fail(params),
      });
    };
    expectTypeOf(refused).toBeFunction();
  });

  it("a wrap of subscriptions is typed as a wrap of requests is", () => {
    type Pushing = Transport.Transport | Transport.Subscriptions;
    type Of<Provided, R> = Layer.Layer<Provided, Transport.UnknownChain, R>;
    class Audit extends Context.Service<
      Audit,
      { readonly note: (line: string) => Effect.Effect<void> }
    >()("test/Audit") {}
    class Budget extends Context.Service<Budget, { readonly permits: number }>()("test/Budget") {}
    const http = Transport.http("http://localhost:8545");
    const webSocket = Transport.webSocket("ws://localhost:8545");

    const watched = Transport.wrapSubscriptions({
      subscribe: (params, next, self) => {
        expectTypeOf(params).toEqualTypeOf<ReadonlyArray<unknown>>();
        expectTypeOf(next).toEqualTypeOf<
          (params: ReadonlyArray<unknown>) => Stream.Stream<Transport.Opened, Transport.Error>
        >();
        expectTypeOf(self).toEqualTypeOf<Transport.Self<undefined>>();
        return next(params);
      },
    });
    expectTypeOf(watched).toEqualTypeOf<Transport.Wrap>();
    expectTypeOf(Transport.measuredSubscriptions).toEqualTypeOf<Transport.Wrap>();

    // what `init` gives is the model of `subscribe`, however `init` is written
    Transport.wrapSubscriptions({
      init: () => Effect.map(Semaphore.make(8), (permits) => ({ permits })),
      subscribe: (params, next, { model }) => {
        expectTypeOf(model).toEqualTypeOf<{ permits: Semaphore.Semaphore }>();
        return next(params);
      },
    });
    Transport.wrapSubscriptions({
      init: ({ chain, transport }) => {
        expectTypeOf(chain).toEqualTypeOf<Chain.Chain>();
        expectTypeOf(transport).toEqualTypeOf<string>();
        return Effect.map(Semaphore.make(8), () => `${chain.name} ${transport}`);
      },
      subscribe: (params, next, { model }) => {
        expectTypeOf(model).toEqualTypeOf<string>();
        return next(params);
      },
    });

    // what `init` and `subscribe` need, the layer needs: the scope of the layer is given
    const audited = Transport.wrapSubscriptions({
      init: () =>
        Effect.gen(function* () {
          const { permits } = yield* Budget;
          yield* Effect.forkScoped(Effect.never);
          return permits;
        }),
      subscribe: (params, next) =>
        next(params).pipe(Stream.tap(() => Audit.use((audit) => audit.note("taken")))),
    });
    expectTypeOf(audited).toEqualTypeOf<Transport.Wrap<Audit | Budget>>();

    // it compiles on a transport that does not push, which still does not
    expectTypeOf(Transport.layer(base.pipe(webSocket, audited))).toEqualTypeOf<
      Of<Pushing | Transport.Chains | Call.Reader, Socket.WebSocketConstructor | Audit | Budget>
    >();
    expectTypeOf(Transport.layer(base.pipe(http, audited))).toEqualTypeOf<
      Of<
        Transport.Transport | Transport.Chains | Call.Reader,
        HttpClient.HttpClient | Audit | Budget
      >
    >();
    expectTypeOf(Transport.layer(mainnet.pipe(Transport.http(), watched))).toEqualTypeOf<
      Of<Transport.Transport | Transport.Chains | Call.Reader, HttpClient.HttpClient>
    >();
    // with a wrap of requests, in either order, and as a member
    expectTypeOf(
      Transport.layer(base.pipe(webSocket, Transport.measured, Transport.measuredSubscriptions)),
    ).toEqualTypeOf<Of<Pushing | Transport.Chains | Call.Reader, Socket.WebSocketConstructor>>();
    expectTypeOf(
      Transport.fallback([flow(webSocket, watched, Transport.measured), http]),
    ).toEqualTypeOf<
      Transport.Connector<HttpClient.HttpClient | Socket.WebSocketConstructor, Pushing>
    >();

    expectTypeOf(Transport.metrics.requests).toEqualTypeOf<Metric.Counter<number>>();
    expectTypeOf(Transport.metrics.failures).toEqualTypeOf<Metric.Counter<number>>();
    expectTypeOf(Transport.metrics.duration).toEqualTypeOf<Metric.Histogram<Duration.Duration>>();
    expectTypeOf(Transport.metrics.subscriptions).toEqualTypeOf<Metric.Counter<number>>();
    expectTypeOf(Transport.metrics.pushed).toEqualTypeOf<Metric.Counter<number>>();

    // never called: each is written only to say that it does not compile
    const refused = () => {
      Transport.wrapSubscriptions({
        // @ts-expect-error a subscription fails as a node fails
        subscribe: () => Stream.fail("lost"),
      });
      Transport.wrapSubscriptions({
        // @ts-expect-error the requests of a transport have a wrap of their own
        request: (request: Transport.Request) => Effect.succeed(request),
        subscribe: (params, next) => next(params),
      });
    };
    expectTypeOf(refused).toBeFunction();
  });

  it("a wrap alone is no member of several transports as one: it comes with its transport", () => {
    const http = Transport.http("http://localhost:8545");
    const logged = Transport.wrap({ request: (request, next) => next(request) });
    const watched = Transport.wrapSubscriptions({ subscribe: (params, next) => next(params) });

    // a wrap is not a connector: it has to be told what it wraps
    expectTypeOf(logged).not.toExtend<Transport.Connector<any, any>>();
    expectTypeOf(watched).not.toExtend<Transport.Connector<any, any>>();
    expectTypeOf(flow(http, logged)).toExtend<Transport.Connector<HttpClient.HttpClient>>();
    expectTypeOf(flow(http, logged, watched)).toEqualTypeOf<
      Transport.Connector<HttpClient.HttpClient>
    >();

    // never called: each is written only to say that it does not compile
    const refused = () => {
      // @ts-expect-error a wrap alone in the list: `flow(http, logged)` is the member
      Transport.fallback([http, logged]);
      // @ts-expect-error nor a wrap of subscriptions
      Transport.fallback([http, watched]);
      // @ts-expect-error nor one of the library
      Transport.fallback([http, Transport.measured]);
      Transport.weighted([
        [http, 3],
        // @ts-expect-error nor with a weight
        [logged, 1],
      ]);
      // @ts-expect-error nor where the requests are routed
      Transport.routed([http, logged], (request, members) => members[0].request(request));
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
    const over = Transport.chains([
      mainnet.pipe(Transport.http("https://mainnet.example")),
      base.pipe(Transport.ipc()),
    ]);
    expectTypeOf(over).toEqualTypeOf<
      Layer.Layer<Transport.Chains | Call.Reader, never, HttpClient.HttpClient | Socket.Socket>
    >();
    // however many ask for one client, it is asked for once
    const chains = Transport.chains([
      mainnet.pipe(Transport.http()),
      base.pipe(Transport.webSocket("wss://base.example")),
      sepolia.pipe(Transport.http("https://sepolia.example")),
    ]);
    expectTypeOf(chains).toEqualTypeOf<
      Layer.Layer<
        Transport.Chains | Call.Reader,
        never,
        HttpClient.HttpClient | Socket.WebSocketConstructor
      >
    >();
  });

  it("a list of chains kept in a variable remembers what its transports need", () => {
    type Needed = HttpClient.HttpClient | Socket.Socket;
    const list = [
      mainnet.pipe(Transport.http()),
      base.pipe(Transport.ipc()),
      sepolia.pipe(Transport.http("https://sepolia.example")),
    ];
    // two transports are two types: the list keeps each
    expectTypeOf(list).toEqualTypeOf<
      Array<
        | Transport.Connected<Socket.Socket, Transport.Transport | Transport.Subscriptions>
        | Transport.Connected<HttpClient.HttpClient>
      >
    >();
    expectTypeOf(Transport.chains(list)).toEqualTypeOf<
      Layer.Layer<Transport.Chains | Call.Reader, never, Needed>
    >();
    // and through a wrap, each chain mapped
    expectTypeOf(Transport.chains(list.map(Transport.measured))).toEqualTypeOf<
      Layer.Layer<Transport.Chains | Call.Reader, never, Needed>
    >();
    const audited = Transport.wrap({
      request: (request, next) => Effect.andThen(Effect.service(Stamp), next(request)),
    });
    expectTypeOf(Transport.chains(list.map(audited))).toEqualTypeOf<
      Layer.Layer<Transport.Chains | Call.Reader, never, Needed | Stamp>
    >();
    // one transport of the list, as its layer
    const [, second] = list;
    // it may be the one over HTTP: nothing says that it pushes
    expectTypeOf(Transport.layer(second!)).toEqualTypeOf<
      Layer.Layer<
        Transport.Transport | Transport.Chains | Call.Reader,
        Transport.UnknownChain,
        Needed
      >
    >();

    const height = Eth.blockNumber().pipe(Transport.on(base));
    // an `HttpClient` alone leaves the list without the socket it needs
    const half = Layer.provide(Transport.chains(list), FetchHttpClient.layer);
    expectTypeOf(half).toEqualTypeOf<
      Layer.Layer<Transport.Chains | Call.Reader, never, Socket.Socket>
    >();
    const measured = Transport.chains(list.map(Transport.measured)).pipe(
      Layer.provide(FetchHttpClient.layer),
    );
    // never called: each is written only to say that it does not compile
    const refused = () => {
      // @ts-expect-error the wrong service: nothing gives the socket of the list
      void Effect.runPromise(Effect.provide(height, half));
      // @ts-expect-error nor after a wrap over the list
      void Effect.runPromise(Effect.provide(height, measured));
      const connected = base.pipe(Transport.http("https://base.example"));
      // a list said to hold chains no longer says how each is reached
      const unsaid: Array<Chain.Chain> = [mainnet, connected];
      // @ts-expect-error so it is none of a program's chains
      Transport.chains(unsaid);
      // @ts-expect-error a chain alone has no transport
      Transport.layer(mainnet);
      // @ts-expect-error a transport that is not called is none
      Transport.layer(mainnet.pipe(Transport.http));
      // @ts-expect-error a URL that is absent is not one that was left out
      Transport.http(undefined);
      // @ts-expect-error nor is that of a WebSocket
      Transport.webSocket(undefined);
      // @ts-expect-error and is none in a list of chains
      Transport.chains([base.pipe(Transport.http()), mainnet]);
      // @ts-expect-error there is nothing to wrap
      mainnet.pipe(Transport.measured);
    };
    expectTypeOf(refused).toBeFunction();

    // a chain with a transport is a chain still, and one alone has none
    expectTypeOf<Transport.Connected>().toExtend<Chain.Chain>();
    expectTypeOf<Chain.Chain>().not.toExtend<Transport.Connected<any, any>>();
    expectTypeOf(Transport.on).toBeCallableWith(mainnet);
    expectTypeOf(Transport.on).toBeCallableWith(base.pipe(Transport.http("https://base.example")));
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
