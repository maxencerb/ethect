/** Blocks and several chains, as an application writes them against the built package. */
import { Block, type Chain, type RpcError, Transport, type TransportError } from "@ethect/core";
import { Eth } from "@ethect/core/rpc";
import { Config, Effect, Layer, type Redacted, Stream } from "effect";
import { FetchHttpClient } from "effect/http";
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
const Chains = Transport.chains({
  1: Transport.http(keyed),
  8453: Transport.http("https://mainnet.base.org"),
}).pipe(Layer.provide(FetchHttpClient.layer));
expectType<Same<typeof Chains, Layer.Layer<Transport.Chains>>>();

// a URL with a key in it is read from the environment as a secret, and taken as it is
const fromEnvironment = Effect.map(Config.Redacted("RPC_URL"), Transport.http);
expectType<Same<Effect.Success<typeof fromEnvironment>, ReturnType<typeof Transport.http>>>();

const read = Eth.blockNumber();
// @ts-expect-error against several chains, a program that does not say its chain does not compile
void Effect.runPromise(Effect.provide(read, Chains));

const onBase = read.pipe(Transport.on(8453));
type Read = Effect.Error<typeof read>;
expectType<
  Same<typeof onBase, Effect.Effect<bigint, Read | Transport.UnknownChain, Transport.Chains>>
>();
void Effect.runPromise(Effect.provide(onBase, Chains));

// a stream is put on a chain the same way
const heads = Block.watch.pipe(Transport.on(8453));
expectType<
  Same<typeof heads, Stream.Stream<Block.Head, Failure | Transport.UnknownChain, Transport.Chains>>
>();

// the chain of a part of a program, without asking: the key it was given under
const chainId = Transport.chainId.pipe(Transport.on(8453));
expectType<
  Same<typeof chainId, Effect.Effect<number, Failure | Transport.UnknownChain, Transport.Chains>>
>();

// a chain the program has no node for is a failure with a tag, like every other
const caught = onBase.pipe(
  Effect.catchTag("UnknownChain", (error) => Effect.succeed(BigInt(error.chainId))),
);
expectType<Same<Effect.Error<typeof caught>, Read>>();

// --- the reconnect signal ---------------------------------------------------------------------
type Connections = Transport.Subscriptions["Service"]["connections"];
expectType<Same<Connections, Stream.Stream<number, Failure>>>();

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

// --- a chain is plain data --------------------------------------------------------------------
const base: Chain.Chain = {
  id: 8453,
  name: "Base",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: ["https://mainnet.base.org"],
};
expectType<Same<typeof base.explorer, string | undefined>>();
