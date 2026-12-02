import { assert, describe, it } from "@effect/vitest";
import { Context, Effect, Layer, Option, PubSub, Stream } from "effect";
import { Block, Transport, TransportError } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import * as MockChain from "../harness/mockChain.ts";

/** A node as a transport's layer, which notes how many times it is built and closed. */
const transportOf = (node: MockChain.MockChain) => {
  const life = { built: 0, closed: 0 };
  const layer = Layer.effect(Transport.Transport)(
    Effect.acquireRelease(
      Effect.sync(() => {
        life.built++;
        return Transport.Transport.of({ request: node.transport.request });
      }),
      () => Effect.sync(() => life.closed++),
    ),
  );
  return { life, layer };
};

/** The same, as a transport that can push. */
const pushingTransportOf = (node: MockChain.MockChain) =>
  Layer.effectContext(
    Effect.gen(function* () {
      const scope = yield* Effect.scope;
      const items = yield* PubSub.unbounded<Transport.PushedItem>();
      const { request } = node.transport;
      return Context.make(Transport.Transport, { request }).pipe(
        Context.add(
          Transport.Subscriptions,
          Transport.subscriptionsOver({ request, items, scope }),
        ),
      );
    }),
  );

const twoChains = () => {
  const mainnet = MockChain.make({ chainId: 1, length: 5 });
  const base = MockChain.make({ chainId: 8453, length: 9 });
  const transports = { mainnet: transportOf(mainnet), base: transportOf(base) };
  const Chains = Transport.chains({ 1: transports.mainnet.layer, 8453: transports.base.layer });
  return { mainnet, base, transports, Chains };
};

describe("Transport.chains", () => {
  it.effect("builds each transport the first time it is used, once, and keeps it", () =>
    Effect.gen(function* () {
      const { mainnet, transports, Chains } = twoChains();
      yield* Effect.gen(function* () {
        assert.deepStrictEqual([transports.mainnet.life.built, transports.base.life.built], [0, 0]);
        // many at once, as a page that reads on load
        const heights = yield* Effect.all(
          Array.from({ length: 50 }, () => Eth.blockNumber().pipe(Transport.on(1))),
          { concurrency: "unbounded" },
        );
        assert.deepStrictEqual(heights, Array(50).fill(4n));
        yield* Eth.blockNumber().pipe(Transport.on(1));
        assert.deepStrictEqual([transports.mainnet.life.built, transports.base.life.built], [1, 0]);
        // and the node was asked which chain it is on once
        assert.strictEqual(mainnet.count("eth_chainId"), 1);

        yield* Eth.blockNumber().pipe(Transport.on(8453));
        assert.deepStrictEqual([transports.mainnet.life.built, transports.base.life.built], [1, 1]);
        assert.strictEqual(transports.mainnet.life.closed, 0);
      }).pipe(Effect.provide(Chains));
      // the transports go with the layer
      assert.deepStrictEqual([transports.mainnet.life.closed, transports.base.life.closed], [1, 1]);
    }),
  );

  it.effect("gives what the transports need from where it is provided", () =>
    Effect.gen(function* () {
      class Endpoint extends Context.Service<Endpoint, MockChain.MockChain>()("test/Endpoint") {}
      const needing = Layer.effect(Transport.Transport)(
        Effect.map(Endpoint, (node) => Transport.Transport.of({ request: node.transport.request })),
      );
      const here = MockChain.make({ chainId: 1, length: 3 });
      const elsewhere = MockChain.make({ chainId: 1, length: 7 });
      const height = yield* Eth.blockNumber().pipe(
        Transport.on(1),
        // whoever is first on the chain has another one in context: it is not the transport's
        Effect.provideService(Endpoint, elsewhere),
        Effect.provide(
          Transport.chains({ 1: needing }).pipe(Layer.provide(Layer.succeed(Endpoint)(here))),
        ),
      );
      assert.strictEqual(height, 2n);
    }),
  );
});

describe("Transport.on", () => {
  it.effect("puts an effect and a stream on the node of their chain", () =>
    Effect.gen(function* () {
      const { mainnet, base, Chains } = twoChains();
      yield* Effect.gen(function* () {
        assert.strictEqual(yield* Eth.blockNumber().pipe(Transport.on(1)), 4n);
        assert.strictEqual(yield* Eth.blockNumber().pipe(Transport.on(8453)), 8n);
        const heads = yield* Effect.all([
          Block.watch.pipe(Transport.on(1), Stream.runHead),
          Block.watch.pipe(Transport.on(8453), Stream.runHead),
        ]);
        assert.deepStrictEqual(heads, [Option.some(mainnet.at(4)), Option.some(base.at(8))]);
      }).pipe(Effect.provide(Chains));
    }),
  );

  it.effect("fails with UnknownChain for a chain that was not given, an effect and a stream", () =>
    Effect.gen(function* () {
      const { Chains } = twoChains();
      yield* Effect.gen(function* () {
        const ofEffect = yield* Eth.blockNumber().pipe(Transport.on(10), Effect.flip);
        const ofStream = yield* Block.watch.pipe(Transport.on(10), Stream.runDrain, Effect.flip);
        for (const error of [ofEffect, ofStream]) {
          assert.isTrue(error._tag === "TransportUnknownChain" && error.chainId === 10);
          assert.strictEqual(
            error.message,
            "No transport was given for chain 10: Transport.chains has 1, 8453",
          );
        }
        // and by its tag, as every failure
        const caught = yield* Eth.blockNumber().pipe(
          Transport.on(10),
          Effect.catchTag("TransportUnknownChain", (error) => Effect.succeed(error.chainId)),
        );
        assert.strictEqual(caught, 10);
      }).pipe(Effect.provide(Chains));
    }),
  );

  it.effect("refuses a transport that is on another chain than the one it was given for", () =>
    Effect.gen(function* () {
      const base = MockChain.make({ chainId: 8453 });
      const { life, layer } = transportOf(base);
      yield* Effect.gen(function* () {
        const error = yield* Eth.blockNumber().pipe(Transport.on(1), Effect.flip);
        assert.isTrue(error._tag === "TransportUnknownChain" && error.chainId === 1);
        assert.strictEqual(error.message, "The transport given for chain 1 is on chain 8453");
        // nothing was read from the wrong chain, and it is not asked again
        assert.strictEqual(
          (yield* Eth.blockNumber().pipe(Transport.on(1), Effect.flip))._tag,
          "TransportUnknownChain",
        );
        assert.deepStrictEqual(base.calls, [["eth_chainId"]]);
        assert.strictEqual(life.built, 1);
      }).pipe(Effect.provide(Transport.chains({ 1: layer })));
    }),
  );

  it.effect("does not refuse a node that cannot say its chain: its calls fail by themselves", () =>
    Effect.gen(function* () {
      const down = new TransportError.TransportError({
        reason: { _tag: "Unreachable" },
        message: "The node is down",
      });
      const away = Layer.succeed(Transport.Transport)({ request: () => Effect.fail(down) });
      yield* Effect.gen(function* () {
        assert.strictEqual(yield* Eth.blockNumber().pipe(Transport.on(1), Effect.flip), down);
        // the chain of the transport is still the one it was given for
        assert.strictEqual(yield* Transport.chainId.pipe(Transport.on(1)), 1);
      }).pipe(Effect.provide(Transport.chains({ 1: away })));
    }),
  );

  it.effect("the chain id under it is the key: the node is asked once, when first used", () =>
    Effect.gen(function* () {
      const { base, Chains } = twoChains();
      yield* Effect.gen(function* () {
        const ids = yield* Effect.all(
          Array.from({ length: 20 }, () => Transport.chainId.pipe(Transport.on(8453))),
          { concurrency: "unbounded" },
        );
        assert.deepStrictEqual(ids, Array(20).fill(8453));
        assert.strictEqual(yield* Transport.chainId.pipe(Transport.on(8453)), 8453);
        // the one request is the check of the transport: `Transport.chainId` sends none
        assert.deepStrictEqual(base.calls, [["eth_chainId"]]);
      }).pipe(Effect.provide(Chains));
    }),
  );

  it.effect("gives what the chain pushes with, and hides what another chain pushes with", () =>
    Effect.gen(function* () {
      const mainnet = MockChain.make({ chainId: 1 });
      const base = MockChain.make({ chainId: 8453 });
      const canPush = Effect.map(Effect.serviceOption(Transport.Subscriptions), Option.isSome);
      yield* Effect.gen(function* () {
        assert.isFalse(yield* canPush.pipe(Transport.on(1)));
        assert.isTrue(yield* canPush.pipe(Transport.on(8453)));
        // a part on a chain that cannot push, inside a part on one that can
        assert.isFalse(yield* canPush.pipe(Transport.on(1), Transport.on(8453)));
        assert.isTrue(yield* canPush.pipe(Transport.on(8453), Transport.on(1)));
        // and the same for a stream, which reads what is around it when it runs
        const pushes = (...chains: ReadonlyArray<number>) =>
          chains
            .reduce(
              (stream, chain) => stream.pipe(Transport.on(chain)),
              Stream.fromEffect(canPush) as Stream.Stream<boolean, Transport.UnknownChain, any>,
            )
            .pipe(Stream.runCollect);
        assert.deepStrictEqual(yield* pushes(1), [false]);
        assert.deepStrictEqual(yield* pushes(8453), [true]);
        assert.deepStrictEqual(yield* pushes(1, 8453), [false]);
        assert.deepStrictEqual(yield* pushes(8453, 1), [true]);
        // so the blocks watched there are polled from its own node
        const head = yield* Block.watch.pipe(Transport.on(1), Transport.on(8453), Stream.runHead);
        assert.deepStrictEqual(head, Option.some(mainnet.at()));
      }).pipe(
        Effect.provide(
          Transport.chains({ 1: transportOf(mainnet).layer, 8453: pushingTransportOf(base) }),
        ),
      );
    }),
  );

  it.effect("two parts of a program on one chain share its transport", () =>
    Effect.gen(function* () {
      const { transports, Chains } = twoChains();
      const transport = Effect.service(Transport.Transport);
      yield* Effect.gen(function* () {
        const [first, second] = yield* Effect.all(
          [transport.pipe(Transport.on(1)), transport.pipe(Transport.on(1))],
          { concurrency: "unbounded" },
        );
        assert.strictEqual(first, second);
        assert.notStrictEqual(first, yield* transport.pipe(Transport.on(8453)));
        assert.strictEqual(transports.mainnet.life.built, 1);
      }).pipe(Effect.provide(Chains));
    }),
  );
});
