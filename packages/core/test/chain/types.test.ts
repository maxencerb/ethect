import { describe, expectTypeOf, it } from "@effect/vitest";
import {
  Context,
  type DateTime,
  type Duration,
  Effect,
  Layer,
  type Pipeable,
  type Result,
  Stream,
} from "effect";
import { FetchHttpClient } from "effect/http";
import { base, mainnet } from "../../src/chains.ts";
import {
  type Address,
  Block,
  type Call,
  Chain,
  type CodecError,
  Transport,
} from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";

class Greeting extends Context.Service<Greeting, string>()("test/Greeting") {}

declare const failing: Layer.Layer<Transport.Transport, "no node">;

// The assertions are checked by `vp check`: the effects built here are never run.
describe("types of blocks and chains", () => {
  it("the blocks of a transport are a stream that needs nothing but the transport", () => {
    expectTypeOf(Block.watch).toEqualTypeOf<
      Stream.Stream<Block.Head, Transport.Error, Transport.Transport>
    >();
    expectTypeOf<Block.Head>().toEqualTypeOf<{
      readonly number: bigint;
      readonly hash: `0x${string}`;
      readonly parentHash: `0x${string}`;
      readonly timestamp: bigint;
      // a header before London has none
      readonly baseFeePerGas?: bigint;
    }>();
    expectTypeOf(Block.Interval).toEqualTypeOf<Context.Reference<Duration.Input | "auto">>();
  });

  it("the block of a time says why there is none, and needs nothing but the transport", () => {
    expectTypeOf(Block.at).toEqualTypeOf<
      (
        time: DateTime.DateTime,
      ) => Effect.Effect<Block.Head, Block.NotFound | Transport.Error, Transport.Transport>
    >();
    expectTypeOf<Block.NotFound["reason"]["_tag"]>().toEqualTypeOf<
      "BeforeFirst" | "NotYet" | "Unavailable"
    >();
  });

  it("a refresh gives what each run ended with, and fails with nothing", () => {
    const heights = Block.refresh((head) =>
      head.number > 10n ? Effect.fail("late" as const) : Effect.succeed(head.number),
    );
    expectTypeOf(heights).toEqualTypeOf<
      Stream.Stream<Result.Result<bigint, "late" | Transport.Error>, never, Transport.Transport>
    >();
    // what the run needs, the stream needs
    const read = Block.refresh(() => Effect.service(Greeting));
    expectTypeOf(read).toEqualTypeOf<
      Stream.Stream<Result.Result<string, Transport.Error>, never, Greeting | Transport.Transport>
    >();
  });

  it("a program that reads does not compile against several chains unless it says its chain", () => {
    const Chains = Transport.chains([
      mainnet.pipe(Transport.http("https://mainnet.example")),
      base.pipe(Transport.http("https://base.example")),
    ]).pipe(Layer.provide(FetchHttpClient.layer));
    expectTypeOf(Chains).toEqualTypeOf<Layer.Layer<Transport.Chains | Call.Reader>>();

    const read = Eth.chainId();
    // never called: a program is only run to say that it cannot be
    const unsaid = () => {
      // @ts-expect-error the chains are no transport: nothing says which node is asked
      void Effect.runPromise(Effect.provide(read, Chains));
      // @ts-expect-error nor for a stream
      void Effect.runPromise(Effect.provide(Stream.runDrain(Block.watch), Chains));
    };
    expectTypeOf(unsaid).toBeFunction();

    const onBase = read.pipe(Transport.on(base), Effect.provide(Chains));
    expectTypeOf(onBase).toEqualTypeOf<
      Effect.Effect<number, Transport.Error | CodecError.CodecError | Transport.UnknownChain>
    >();
    const watched = Block.watch.pipe(Transport.on(8453));
    expectTypeOf(watched).toEqualTypeOf<
      Stream.Stream<Block.Head, Transport.Error | Transport.UnknownChain, Transport.Chains>
    >();
  });

  it("a transport that can fail to be built is not one of the chains", () => {
    // never called: the layer is a type and nothing else
    const refused = () =>
      // @ts-expect-error `Transport.on` fails with `TransportUnknownChain` and nothing else
      Transport.chains([mainnet.pipe(Transport.fromLayer(failing))]);
    expectTypeOf(refused).toBeFunction();
  });

  it("a transport that pushes says when the node took a subscription, with what it then pushes", () => {
    expectTypeOf<Transport.Subscriptions["Service"]["opened"]>().toEqualTypeOf<
      (params: ReadonlyArray<unknown>) => Stream.Stream<Transport.Opened, Transport.Error>
    >();
    expectTypeOf<Transport.Opened>().toEqualTypeOf<{
      readonly id: string;
      readonly items: Stream.Stream<unknown, Transport.Error>;
    }>();
    // a service written by hand gives two members, and nothing else
    expectTypeOf<keyof Transport.Subscriptions["Service"]>().toEqualTypeOf<
      "subscribe" | "opened"
    >();
  });

  it("a chain is plain data that pipes", () => {
    expectTypeOf<Chain.Fields>().toEqualTypeOf<{
      readonly id: number;
      readonly name: string;
      readonly icon?: string;
      readonly nativeCurrency: {
        readonly name: string;
        readonly symbol: string;
        readonly decimals: number;
      };
      readonly rpc: {
        readonly http: ReadonlyArray<string>;
        readonly webSocket?: ReadonlyArray<string>;
      };
      readonly explorers?: ReadonlyArray<{ readonly name: string; readonly url: string }>;
      readonly blockTime?: Duration.Duration;
      readonly contracts?: {
        readonly multicall3?: Chain.Deployment;
        readonly ensUniversalResolver?: Chain.Deployment;
      };
      readonly testnet?: boolean;
      readonly local?: boolean;
      readonly sourceId?: number;
      readonly opStack?: Chain.OpStackContracts;
    }>();
    expectTypeOf<Chain.Deployment>().toEqualTypeOf<{
      readonly address: Address.Address;
      readonly blockCreated: bigint;
    }>();
    expectTypeOf(Chain.make).toEqualTypeOf<{
      (fields: Chain.Fields & Pick<Chain.OpStack, "sourceId" | "opStack">): Chain.OpStack;
      (fields: Chain.Fields): Chain.Chain;
    }>();
    expectTypeOf<Chain.Chain>().toExtend<Chain.Fields & Pipeable.Pipeable>();
    expectTypeOf(mainnet).toEqualTypeOf<Chain.Chain>();
    // a chain of the OP Stack says where its contracts are, and is a chain like any other
    expectTypeOf(base).toEqualTypeOf<Chain.OpStack>();
    expectTypeOf<Chain.OpStack>().toExtend<Chain.Chain>();
    expectTypeOf<Chain.Chain>().not.toExtend<Chain.OpStack>();
    // a chain with its transport is that chain still, and one alone has none
    const connected = base.pipe(Transport.http("https://base.example"));
    expectTypeOf(connected).toExtend<Chain.Chain>();
    expectTypeOf<Chain.Chain>().not.toExtend<Transport.Connected<any, any>>();
    // a connector takes either, and puts its transport in place of any the chain had
    expectTypeOf(connected.pipe(Transport.webSocket("wss://base.example"))).toEqualTypeOf<
      ReturnType<ReturnType<typeof Transport.webSocket>>
    >();
  });
});
