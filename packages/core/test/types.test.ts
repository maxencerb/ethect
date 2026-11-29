import { describe, expectTypeOf, it } from "@effect/vitest";
import { type Effect, type Layer, Schema, type Stream } from "effect";
import type { HttpClient } from "effect/http";
import type { Socket } from "effect/socket";
import {
  Address,
  type CodecError,
  type Hash,
  Quantity,
  type RpcError,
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

  it("each transport provides what it can do and asks for its platform piece", () => {
    expectTypeOf(Transport.http("http://localhost:8545")).toEqualTypeOf<
      Layer.Layer<Transport.Transport, never, HttpClient.HttpClient>
    >();
    expectTypeOf(Transport.webSocket("ws://localhost:8545")).toEqualTypeOf<
      Layer.Layer<Transport.Transport | Transport.Subscriptions, never, Socket.WebSocketConstructor>
    >();
    expectTypeOf(Transport.ipc()).toEqualTypeOf<
      Layer.Layer<Transport.Transport | Transport.Subscriptions, never, Socket.Socket>
    >();
    expectTypeOf(Transport.subscriptionsOver).returns.toEqualTypeOf<
      Transport.Subscriptions["Service"]
    >();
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
