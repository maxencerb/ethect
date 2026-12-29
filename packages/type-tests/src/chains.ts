/** Blocks and several chains, as an application writes them against the built package. */
import {
  Block,
  type Call,
  Chain,
  type RpcError,
  Transport,
  type TransportError,
} from "@ethect/core";
import { base, mainnet } from "@ethect/core/chains";
import { Eth } from "@ethect/core/rpc";
import { Config, Duration, Effect, Layer, type Redacted, Stream } from "effect";
import { FetchHttpClient, type HttpClient } from "effect/http";
import type { Socket } from "effect/socket";
import { expectType, type Same } from "./assert.js";

type Failure = RpcError.RpcError | TransportError.TransportError;

// --- one stream of blocks per transport ------------------------------------------------------
expectType<Same<typeof Block.watch, Stream.Stream<Block.Head, Failure, Transport.Transport>>>();
expectType<Same<Block.Head["number"], bigint>>();
expectType<Same<Block.Head["parentHash"], `0x${string}`>>();

// how often a transport that cannot push is asked: a reference, replaced for what is inside
const every = Block.watch.pipe(Stream.provideService(Block.Interval, "2 seconds"));
expectType<Same<typeof every, typeof Block.watch>>();
Stream.provideService(Block.Interval, "auto");
// @ts-expect-error an interval is a duration, or "auto"
Stream.provideService(Block.Interval, "often");

// --- several chains ---------------------------------------------------------------------------
declare const keyed: Redacted.Redacted<string>;
const Chains = Transport.chains([
  mainnet.pipe(Transport.http(keyed)),
  // the node somebody else runs, which is asked over HTTP too
  base.pipe(Transport.http()),
]);
// the chains, and the reader that batches
// and the HTTP client the program gives, once for all of them
expectType<
  Same<typeof Chains, Layer.Layer<Transport.Chains | Call.Reader, never, HttpClient.HttpClient>>
>();
// the chains alone, for a program that reads no contract
const BareChains = Transport.bareChains([
  mainnet.pipe(Transport.http(keyed)),
  base.pipe(Transport.http()),
]);
expectType<Same<typeof BareChains, Layer.Layer<Transport.Chains, never, HttpClient.HttpClient>>>();
// what the transports of the list need is what the layer needs
const Pushed = Transport.chains([
  mainnet.pipe(Transport.webSocket("wss://mainnet.example")),
  base.pipe(Transport.http()),
]);
expectType<
  Same<
    typeof Pushed,
    Layer.Layer<
      Transport.Chains | Call.Reader,
      never,
      HttpClient.HttpClient | Socket.WebSocketConstructor
    >
  >
>();
// @ts-expect-error a chain alone has no node: it is given yours, or its public one by name
Transport.chains([mainnet.pipe(Transport.http(keyed)), base]);
// @ts-expect-error a transport alone is on no chain: it is piped into one
Transport.chains([Transport.http("https://mainnet.example")]);
// @ts-expect-error the list replaced the record of transports by chain id
Transport.chains({ 1: Transport.http("https://mainnet.example") });

// a URL with a key in it is read from the environment as a secret, and taken as it is
const fromEnvironment = Effect.map(Config.Redacted("RPC_URL"), Transport.http);
expectType<Same<Effect.Success<typeof fromEnvironment>, ReturnType<typeof Transport.http>>>();

const read = Eth.blockNumber();
const Served = Layer.provide(Chains, FetchHttpClient.layer);
// @ts-expect-error against several chains, a program that does not say its chain does not compile
void Effect.runPromise(Effect.provide(read, Served));

const onBase = read.pipe(Transport.on(base));
// by its id as well: the chain a wallet is on is a number
const byId = read.pipe(Transport.on(8453));
expectType<Same<typeof byId, typeof onBase>>();
type Read = Effect.Error<typeof read>;
expectType<
  Same<typeof onBase, Effect.Effect<bigint, Read | Transport.UnknownChain, Transport.Chains>>
>();
void Effect.runPromise(Effect.provide(onBase, Served));

// a stream is put on a chain the same way
const heads = Block.watch.pipe(Transport.on(8453));
expectType<
  Same<typeof heads, Stream.Stream<Block.Head, Failure | Transport.UnknownChain, Transport.Chains>>
>();

// the chain of a part of a program, without asking: the one its transport was given for
const chainId = Transport.chainId.pipe(Transport.on(8453));
expectType<
  Same<typeof chainId, Effect.Effect<number, Failure | Transport.UnknownChain, Transport.Chains>>
>();

// a chain the program has no node for is a failure with a tag, like every other
const caught = onBase.pipe(
  Effect.catchTag("TransportUnknownChain", (error) => Effect.succeed(BigInt(error.chainId))),
);
expectType<Same<Effect.Error<typeof caught>, Read>>();

// --- when the node took a subscription --------------------------------------------------------
declare const subscriptions: Transport.Subscriptions["Service"];
const opened = subscriptions.opened(["newHeads"]);
expectType<Same<typeof opened, Stream.Stream<Transport.Opened, Failure>>>();
// what a watcher writes: once the node has the subscription, a read, then what it pushes
const watched = opened.pipe(
  Stream.switchMap(({ id, items }) => Stream.concat(Stream.fromEffect(Eth.blockNumber()), items)),
);
expectType<Same<Stream.Success<typeof watched>, unknown>>();
expectType<Same<Transport.Opened["id"], string>>();
expectType<Same<Transport.Opened["items"], Stream.Stream<unknown, Failure>>>();
// the two members a service written by hand gives
expectType<Same<keyof Transport.Subscriptions["Service"], "subscribe" | "opened">>();

// --- an application on one chain --------------------------------------------------------------
const One = Transport.layer(base.pipe(Transport.http("https://base.example")));
expectType<
  Same<
    typeof One,
    Layer.Layer<
      Transport.Transport | Transport.Chains | Call.Reader,
      Transport.UnknownChain,
      HttpClient.HttpClient
    >
  >
>();
// @ts-expect-error a chain alone has no node
Transport.layer(base);
// the transport alone, without the reader
const Lean = Transport.bare(base.pipe(Transport.http("https://base.example")));
expectType<
  Same<typeof Lean, Layer.Layer<Transport.Transport, Transport.UnknownChain, HttpClient.HttpClient>>
>();
// @ts-expect-error a chain alone has no node
Transport.bare(base);
// it is a transport: the program says no chain
void Effect.runPromise(read.pipe(Effect.provide(One), Effect.provide(FetchHttpClient.layer)));
// and a list of one: a part that says its chain runs too, and one on another chain fails there
void Effect.runPromise(
  read.pipe(Transport.on(mainnet), Effect.provide(One), Effect.provide(FetchHttpClient.layer)),
);
void Effect.runPromise(
  // @ts-expect-error the transport alone is no list
  read.pipe(Transport.on(base), Effect.provide(Lean), Effect.provide(FetchHttpClient.layer)),
);
// @ts-expect-error a node over HTTP is asked with the client the program gives
void Effect.runPromise(read.pipe(Effect.provide(One)));
// a transport that pushes still does
const Live = Transport.layer(base.pipe(Transport.webSocket("wss://base.example")));
expectType<
  Same<
    typeof Live,
    Layer.Layer<
      Transport.Transport | Transport.Subscriptions | Transport.Chains | Call.Reader,
      Transport.UnknownChain,
      Socket.WebSocketConstructor
    >
  >
>();
// @ts-expect-error a transport alone is no layer: nothing says its chain
Effect.provide(read, Transport.http("https://base.example"));

// --- a chain is plain data --------------------------------------------------------------------
const mine = Chain.make({
  id: 999,
  name: "Mine",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpc: { http: ["https://rpc.mine.example"] },
  blockTime: Duration.seconds(2),
});
expectType<Same<typeof mine, Chain.Chain>>();
// one of the OP Stack also says where its bridge is on the chain it settles on
expectType<Same<typeof base, Chain.OpStack>>();
expectType<Same<typeof mainnet, Chain.Chain>>();
expectType<Same<typeof mine.contracts, Chain.Fields["contracts"]>>();
expectType<Same<NonNullable<typeof mine.contracts>["multicall3"], Chain.Deployment | undefined>>();
expectType<
  Same<
    typeof mine.explorers,
    ReadonlyArray<{ readonly name: string; readonly url: string }> | undefined
  >
>();
// a chain with its transport is still that chain
const connected = mine.pipe(Transport.http("https://rpc.mine.example"));
expectType<Same<typeof connected, Transport.Connected<HttpClient.HttpClient>>>();
expectType<Same<typeof connected.id, number>>();
expectType<Same<typeof connected extends Chain.Chain ? true : false, true>>();
// and a list keeps what the transport of each needs
const list = [mine.pipe(Transport.http()), base.pipe(Transport.webSocket("wss://base.example"))];
const Listed = Transport.chains(list);
expectType<
  Same<
    typeof Listed,
    Layer.Layer<
      Transport.Chains | Call.Reader,
      never,
      HttpClient.HttpClient | Socket.WebSocketConstructor
    >
  >
>();
const Measured = Transport.chains(list.map(Transport.measured));
expectType<Same<typeof Measured, typeof Listed>>();
// a service that is missing is a compile error: an HTTP client alone leaves the socket wanted
const Asking = Transport.chains([
  mine.pipe(Transport.http("https://rpc.mine.example")),
  base.pipe(Transport.ipc()),
]);
expectType<
  Same<
    typeof Asking,
    Layer.Layer<Transport.Chains | Call.Reader, never, HttpClient.HttpClient | Socket.Socket>
  >
>();
const Half = Layer.provide(Asking, FetchHttpClient.layer);
expectType<Same<typeof Half, Layer.Layer<Transport.Chains | Call.Reader, never, Socket.Socket>>>();
// @ts-expect-error nothing gives the socket of the list
void Effect.runPromise(read.pipe(Transport.on(base), Effect.provide(Half)));
// a list said to hold chains no longer says how each is reached
const unsaid: Array<Chain.Chain> = [mine, connected];
// @ts-expect-error so it is none of a program's chains
Transport.chains(unsaid);
// @ts-expect-error a chain has an id, a name, a currency and its public URLs
Chain.make({ id: 999, name: "Mine" });
