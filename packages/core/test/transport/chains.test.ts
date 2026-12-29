import { assert, describe, it } from "@effect/vitest";
import { Context, Effect, Exit, Layer, Option, PubSub, Stream } from "effect";
import { mainnet as ethereum } from "../../src/chains.ts";
import { Ens } from "../../src/ens.ts";
import { Block, Chain, Erc20, Transport, TransportError } from "../../src/index.ts";
import { subscription } from "../../src/events/sources/subscription.ts";
import { Eth } from "../../src/rpc.ts";
import { me, token, USDC } from "../call/cache/machines.ts";
import * as FakeNode from "../call/fakeNode.ts";
import { askedOnce } from "../harness/askedOnce.ts";
import { chain, multicall3 } from "../harness/chains.ts";
import { reasonOf } from "../harness/reasonOf.ts";
import * as MockChain from "../harness/mockChain.ts";
import * as MockFetch from "../harness/mockFetch.ts";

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
  const Chains = Transport.chains([
    chain(1).pipe(Transport.fromLayer(transports.mainnet.layer)),
    chain(8453).pipe(Transport.fromLayer(transports.base.layer)),
  ]);
  return { mainnet, base, transports, Chains };
};

/** An HTTP server that answers as a node of `node` does, and notes the URLs it was asked at. */
const serving = (node: MockChain.MockChain) => {
  const urls: Array<string> = [];
  const layer = MockFetch.make((request) =>
    Effect.sync(() => {
      urls.push(request.url);
      const body = JSON.parse(request.body);
      const result = node.answer(body.method, body.params);
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id, result }));
    }),
  );
  return { urls, layer };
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

  it.effect("has the last of two entries with one id, once", () =>
    Effect.gen(function* () {
      const on = (length: number) =>
        chain(1).pipe(
          Transport.fromLayer(transportOf(MockChain.make({ chainId: 1, length })).layer),
        );
      const [first, last] = [on(3), on(7)];
      const other = chain(8453).pipe(
        Transport.fromLayer(transportOf(MockChain.make({ chainId: 8453 })).layer),
      );
      yield* Effect.gen(function* () {
        const { all } = yield* Transport.Chains;
        assert.deepStrictEqual(
          all.map(({ id }) => id),
          [1, 8453],
        );
        assert.strictEqual(all[0], last);
        assert.strictEqual(yield* Eth.blockNumber().pipe(Transport.on(1)), 6n);
      }).pipe(Effect.provide(Transport.chains([first, other, last])));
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
          Transport.chains([chain(1).pipe(Transport.fromLayer(needing))]).pipe(
            Layer.provide(Layer.succeed(Endpoint)(here)),
          ),
        ),
      );
      assert.strictEqual(height, 2n);
    }),
  );
});

describe("a chain in the list", () => {
  it.effect("on the node it names is reached over HTTP, at its first URL", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ chainId: 8453, length: 3 });
      const server = serving(node);
      const base = chain(8453, {
        rpc: { http: ["https://one.base.test/rpc", "https://two.base.test"] },
      });
      const height = yield* Eth.blockNumber().pipe(
        Transport.on(base),
        Effect.provide(Transport.chains([base.pipe(Transport.http())])),
        Effect.provide(server.layer),
      );
      assert.strictEqual(height, 2n);
      // the check of its chain, then the read: both at the first URL
      assert.deepStrictEqual(node.calls, [["eth_chainId"], ["eth_blockNumber"]]);
      assert.deepStrictEqual(server.urls, [
        "https://one.base.test/rpc",
        "https://one.base.test/rpc",
      ]);
    }),
  );

  it.effect("on a node it is given is reached there, and the one it names is not asked", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ chainId: 8453, length: 3 });
      const server = serving(node);
      const base = chain(8453, { rpc: { http: ["https://public.base.test"] } });
      yield* Eth.blockNumber().pipe(
        Transport.on(8453),
        Effect.provide(Transport.chains([base.pipe(Transport.http("https://mine.base.test"))])),
        Effect.provide(server.layer),
      );
      assert.deepStrictEqual(server.urls, ["https://mine.base.test/", "https://mine.base.test/"]);
    }),
  );

  it.effect("that names no node says so where it is asked for one", () =>
    Effect.gen(function* () {
      const none = chain(5).pipe(Transport.http());
      const other = chain(1).pipe(Transport.fromLayer(transportOf(MockChain.make()).layer));
      const server = serving(MockChain.make());
      const asked = Eth.blockNumber();
      for (const failing of [
        // the layer of one chain fails, and in a list the chain fails when it is used
        asked.pipe(Effect.provide(Transport.layer(none))),
        asked.pipe(Transport.on(5), Effect.provide(Transport.chains([other, none]))),
        // a wrap is around the same node, which is not there
        asked.pipe(Effect.provide(Transport.layer(Transport.measured(none)))),
      ]) {
        const error = yield* failing.pipe(Effect.provide(server.layer), Effect.flip);
        assert.isTrue(error._tag === "TransportUnknownChain" && error.chainId === 5);
        assert.strictEqual(
          error.message,
          "Chain 5 (chain 5) has no URL in its rpc.http. Give one, chain.pipe(Transport.http(url))",
        );
      }
      assert.deepStrictEqual(server.urls, []);
    }),
  );

  it.effect("that names a node with no URL says that it is the one to correct", () =>
    Effect.gen(function* () {
      const mine = chain(5, { rpc: { http: ["rpc.mine.test"] } }).pipe(Transport.http());
      const error = yield* Eth.blockNumber().pipe(
        Effect.provide(Transport.layer(mine)),
        Effect.provide(serving(MockChain.make()).layer),
        Effect.flip,
      );
      assert.strictEqual(
        error.message,
        "The first URL in the rpc.http of Chain 5 (chain 5) cannot be read: it starts with https://, or http://",
      );
    }),
  );

  // it names a node, and is not sent there unasked: that may be somebody else's
  const own = chain(5, { rpc: { http: ["https://public.test"] } });
  it.effect.each<readonly [how: string, chain: any]>([
    ["alone", own],
    ["with none", { ...own, transport: undefined }],
    ["with a URL", { ...own, transport: "https://1.test" }],
    ["from JSON", JSON.parse(JSON.stringify(own.pipe(Transport.http())))],
  ])("given by a program whose types nobody checks, %s, says what to write", ([, alone]) =>
    Effect.gen(function* () {
      const other = chain(1).pipe(Transport.fromLayer(transportOf(MockChain.make()).layer));
      const server = serving(MockChain.make({ chainId: 5 }));
      const asked = Eth.blockNumber();
      const wrapped = Transport.wrap({ request: (request, next) => next(request) })(alone);
      const failures: ReadonlyArray<Effect.Effect<unknown, unknown, any>> = [
        asked.pipe(Effect.provide(Transport.layer(alone))),
        asked.pipe(Effect.provide(Transport.bare(alone))),
        asked.pipe(Transport.on(5), Effect.provide(Transport.chains([other, alone]))),
        asked.pipe(Effect.provide(Transport.layer(wrapped))),
        asked.pipe(Effect.provide(Transport.layer(Transport.measured(alone)))),
      ];
      for (const failing of failures) {
        const error = yield* failing.pipe(Effect.provide(server.layer), Effect.flip);
        assert.deepInclude(error, {
          _tag: "TransportUnknownChain",
          chainId: 5,
          message:
            "Chain 5 (chain 5) has no transport. Give it one: chain.pipe(Transport.http(url)), or chain.pipe(Transport.http()) for the node that it names",
        });
      }
      assert.deepStrictEqual(server.urls, []);
    }),
  );

  it.effect("is a list like another: kept in a variable, and mapped, each chain is reached", () =>
    Effect.gen(function* () {
      const [open, mine] = [
        MockChain.make({ chainId: 1, length: 3 }),
        MockChain.make({ chainId: 8453, length: 7 }),
      ];
      const server = serving(open);
      // one on the node it names, and one with a transport that pushes: the list keeps the type of each
      const list = [
        chain(1, { rpc: { http: ["https://public.mainnet.test"] } }).pipe(Transport.http()),
        chain(8453).pipe(Transport.fromLayer(pushingTransportOf(mine))),
      ];
      const canPush = Effect.map(Effect.serviceOption(Transport.Subscriptions), Option.isSome);
      for (const Chains of [
        Transport.chains(list),
        Transport.chains(list.map(Transport.measured)),
      ]) {
        yield* Effect.gen(function* () {
          assert.strictEqual(yield* Eth.blockNumber().pipe(Transport.on(1)), 2n);
          assert.strictEqual(yield* Eth.blockNumber().pipe(Transport.on(8453)), 6n);
          assert.isFalse(yield* canPush.pipe(Transport.on(1)));
          assert.isTrue(yield* canPush.pipe(Transport.on(8453)));
        }).pipe(Effect.provide(Chains), Effect.provide(server.layer));
      }
      assert.isTrue(server.urls.every((url) => url === "https://public.mainnet.test/"));
    }),
  );

  it.effect("is the last of those with its id", () =>
    Effect.gen(function* () {
      const [first, last] = [
        MockChain.make({ chainId: 1, length: 2 }),
        MockChain.make({ chainId: 1, length: 6 }),
      ];
      const height = yield* Eth.blockNumber().pipe(
        Transport.on(1),
        Effect.provide(
          Transport.chains([
            chain(1).pipe(Transport.fromLayer(transportOf(first).layer)),
            chain(1).pipe(Transport.fromLayer(transportOf(last).layer)),
          ]),
        ),
      );
      assert.strictEqual(height, 5n);
      assert.lengthOf(first.calls, 0);
    }),
  );

  it("is plain data: piping it gives another chain, and leaves it as it was", () => {
    const base = chain(8453, { rpc: { http: ["https://public.base.test"] } });
    const mine = base.pipe(Transport.http("https://mine.base.test"));
    assert.notStrictEqual<Chain.Chain>(mine, base);
    assert.isFalse("transport" in base);
    assert.deepStrictEqual({ ...mine, transport: undefined }, { ...base, transport: undefined });
    // and it still pipes: the transport given last is the one it has
    const other = mine.pipe(Transport.http("https://other.base.test"));
    assert.notStrictEqual(other.transport, mine.transport);
    assert.strictEqual(Chain.make({ ...base }).id, 8453);
  });
});

describe("Transport.layer", () => {
  it.effect("is the transport of one chain: its node is asked its chain once, when used", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ chainId: 8453, length: 4 });
      const { life, layer } = transportOf(node);
      yield* Effect.gen(function* () {
        // a page is there before any node answers
        assert.deepStrictEqual([life.built, node.calls], [1, []]);
        assert.strictEqual(yield* Eth.blockNumber(), 3n);
        // the chain of the transport is the one it was given for: nobody asks again
        assert.strictEqual(yield* Transport.chainId, 8453);
        assert.strictEqual(node.count("eth_chainId"), 1);
        assert.strictEqual(life.built, 1);
      }).pipe(Effect.provide(Transport.layer(chain(8453).pipe(Transport.fromLayer(layer)))));
      assert.strictEqual(life.closed, 1);
    }),
  );

  it.effect("is on the node that the chain names, when it is given no URL", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ chainId: 10, length: 2 });
      const server = serving(node);
      const height = yield* Eth.blockNumber().pipe(
        Effect.provide(
          Transport.layer(chain(10, { rpc: { http: ["https://op.test"] } }).pipe(Transport.http())),
        ),
        Effect.provide(server.layer),
      );
      assert.strictEqual(height, 1n);
      assert.deepStrictEqual(server.urls, ["https://op.test/", "https://op.test/"]);
    }),
  );

  it.effect("answers nothing when its node is on another chain", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ chainId: 1 });
      const error = yield* Eth.blockNumber().pipe(
        Effect.provide(
          Transport.layer(chain(8453).pipe(Transport.fromLayer(transportOf(node).layer))),
        ),
        Effect.flip,
      );
      assert.deepStrictEqual(reasonOf(error), { _tag: "WrongChain", expected: 8453, actual: 1 });
      assert.strictEqual(
        error.message,
        "The transport custom given for Chain 8453 (chain 8453) is on chain 1",
      );
      // it is a mistake, and no failure of the node: it was not asked again
      assert.deepStrictEqual(node.calls, [["eth_chainId"], ["eth_blockNumber"]]);
    }),
  );

  it.effect("gives what its transport pushes with, on its chain too", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ chainId: 1 });
      const canPush = Effect.map(Effect.serviceOption(Transport.Subscriptions), Option.isSome);
      const over = <R>(transport: Layer.Layer<Transport.Transport, never, R>) =>
        Transport.layer(chain(1).pipe(Transport.fromLayer(transport)));
      for (const pushes of [canPush, canPush.pipe(Transport.on(1))]) {
        assert.isFalse(yield* pushes.pipe(Effect.provide(over(transportOf(node).layer))));
        assert.isTrue(yield* pushes.pipe(Effect.provide(over(pushingTransportOf(node)))));
      }
    }),
  );

  it.effect("is a list of one: what is on its chain is on the same transport", () =>
    Effect.gen(function* () {
      const node = MockChain.make({ chainId: 8453, length: 4 });
      const { life, layer } = transportOf(node);
      const base = chain(8453).pipe(Transport.fromLayer(layer));
      const transport = Effect.service(Transport.Transport);
      yield* Effect.gen(function* () {
        const { all } = yield* Transport.Chains;
        assert.deepStrictEqual(all, [base]);
        assert.strictEqual(yield* transport.pipe(Transport.on(8453)), yield* transport);
        assert.strictEqual(yield* Eth.blockNumber().pipe(Transport.on(base)), 3n);
        assert.strictEqual(yield* Eth.blockNumber(), 3n);
        assert.strictEqual(node.count("eth_chainId"), 1);
        assert.strictEqual(life.built, 1);
        const error = yield* Eth.blockNumber().pipe(Transport.on(1), Effect.flip);
        assert.deepInclude(error, {
          _tag: "TransportUnknownChain",
          chainId: 1,
          message:
            "No transport was given for chain 1: Transport.layer has Chain 8453 (chain 8453)",
        });
      }).pipe(Effect.provide(Transport.layer(base)));
    }),
  );
});

describe("Transport.on", () => {
  it.effect("takes a chain or its id: only the id is read", () =>
    Effect.gen(function* () {
      const { Chains } = twoChains();
      yield* Effect.gen(function* () {
        // a chain that was given no transport here: the one of the list is the transport
        const base = chain(8453, { rpc: { http: ["https://never.asked.test"] } });
        assert.strictEqual(yield* Eth.blockNumber().pipe(Transport.on(base)), 8n);
        assert.strictEqual(yield* Eth.blockNumber().pipe(Transport.on(8453)), 8n);
        const error = yield* Eth.blockNumber().pipe(Transport.on(chain(10)), Effect.flip);
        assert.isTrue(error._tag === "TransportUnknownChain" && error.chainId === 10);
      }).pipe(Effect.provide(Chains));
    }),
  );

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
            "No transport was given for chain 10: Transport.chains has Chain 1 (chain 1), Chain 8453 (chain 8453)",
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
        const first = yield* Eth.blockNumber().pipe(Transport.on(1), Effect.flip);
        const second = yield* Transport.chainId.pipe(Transport.on(1), Effect.flip);
        for (const error of [first, second]) {
          assert.strictEqual(error._tag, "TransportError");
          assert.strictEqual(
            error.message,
            "The transport custom given for Chain 1 (chain 1) is on chain 8453",
          );
        }
        // what was read of the wrong chain was not given, and the next one asks again
        assert.deepStrictEqual(base.calls, [["eth_chainId"], ["eth_blockNumber"], ["eth_chainId"]]);
        assert.strictEqual(life.built, 1);
      }).pipe(Effect.provide(Transport.chains([chain(1).pipe(Transport.fromLayer(layer))])));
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
        const error = yield* Eth.blockNumber().pipe(Transport.on(1), askedOnce, Effect.flip);
        assert.strictEqual(error, down);
      }).pipe(Effect.provide(Transport.chains([chain(1).pipe(Transport.fromLayer(away))])));
    }),
  );

  it.effect("the chain id under it is the key, and the node is asked once whether it is", () =>
    Effect.gen(function* () {
      const { base, Chains } = twoChains();
      yield* Effect.gen(function* () {
        const ids = yield* Effect.all(
          Array.from({ length: 20 }, () => Transport.chainId.pipe(Transport.on(8453))),
          { concurrency: "unbounded" },
        );
        assert.deepStrictEqual(ids, Array(20).fill(8453));
        assert.strictEqual(yield* Transport.chainId.pipe(Transport.on(8453)), 8453);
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
          Transport.chains([
            chain(1).pipe(Transport.fromLayer(transportOf(mainnet).layer)),
            chain(8453).pipe(Transport.fromLayer(pushingTransportOf(base))),
          ]),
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

describe("Transport.fromChains", () => {
  /** A layer that takes a transport and keeps it, as `Ens.layer` does. */
  class Heights extends Context.Service<Heights, Transport.Transport["Service"]>()(
    "test/Heights",
  ) {}
  const heights = Layer.effect(Heights)(Effect.service(Transport.Transport));

  it.effect("gives a layer the transport the program has on that chain", () =>
    Effect.gen(function* () {
      const { mainnet, base, transports, Chains } = twoChains();
      yield* Effect.gen(function* () {
        const kept = yield* Heights;
        const same = yield* Effect.service(Transport.Transport).pipe(Transport.on(1));
        assert.strictEqual(kept, same);
        // built for the layer, once, with the check of its chain. Nobody was on the other
        assert.strictEqual(yield* Transport.chainId.pipe(Transport.on(1)), 1);
        assert.deepStrictEqual(mainnet.calls, [["eth_chainId"]]);
        assert.deepStrictEqual(base.calls, []);
        assert.strictEqual(transports.mainnet.life.built, 1);
      }).pipe(
        Effect.provide(
          heights.pipe(Layer.provide(Transport.fromChains(1)), Layer.provideMerge(Chains)),
        ),
      );
      assert.strictEqual(transports.mainnet.life.closed, 1);
    }),
  );

  it.effect("takes the chain itself, whatever it is piped into: its id is what is read", () =>
    Effect.gen(function* () {
      const { Chains } = twoChains();
      const elsewhere = MockChain.make({ chainId: 1, length: 50 });
      const chainOf = chain(1).pipe(Transport.fromLayer(transportOf(elsewhere).layer));
      const height = yield* Eth.blockNumber().pipe(
        Effect.provide(Transport.fromChains(chainOf).pipe(Layer.provide(Chains))),
      );
      assert.strictEqual(height, 4n);
      assert.deepStrictEqual(elsewhere.calls, []);
    }),
  );

  it.effect("gives each chain of the list its own node", () =>
    Effect.gen(function* () {
      const { Chains } = twoChains();
      const heights = yield* Effect.forEach([1, 8453], (id) =>
        Eth.blockNumber().pipe(
          Effect.provide(Transport.fromChains(id).pipe(Layer.provide(Chains))),
        ),
      );
      assert.deepStrictEqual(heights, [4n, 8n]);
    }),
  );

  /** A node that pushes, which notes how many subscriptions it was asked for. */
  const noting = (node: MockChain.MockChain) => {
    const asked = { count: 0 };
    const opened = () =>
      Stream.suspend(() => {
        asked.count++;
        return Stream.make({ id: "0x1", items: Stream.never });
      });
    const layer = Layer.succeedContext(
      Context.make(Transport.Transport, node.transport).pipe(
        Context.add(Transport.Subscriptions, { subscribe: () => Stream.never, opened }),
      ),
    );
    return { asked, layer };
  };
  const head = Block.watch.pipe(Stream.runHead);

  it.effect("gives what the transport of the chain pushes with, and `Block.watch` finds it", () =>
    Effect.gen(function* () {
      const base = MockChain.make({ chainId: 8453, length: 9 });
      const { asked, layer } = noting(base);
      const seen = yield* head.pipe(
        Effect.provide(
          Transport.fromChains(8453).pipe(
            Layer.provide(Transport.chains([chain(8453).pipe(Transport.fromLayer(layer))])),
          ),
        ),
      );
      assert.deepStrictEqual(seen, Option.some(base.at()));
      assert.strictEqual(asked.count, 1);
    }),
  );

  it.effect("a chain that cannot push does not follow the one around it, as with `on`", () =>
    Effect.gen(function* () {
      const base = MockChain.make({ chainId: 8453, length: 9 });
      const mainnet = MockChain.make({ chainId: 1, length: 5 });
      const { asked, layer } = noting(base);
      const quiet = chain(1).pipe(Transport.fromLayer(transportOf(mainnet).layer));
      const logs = subscription
        .logs({ topics: [], fromBlock: 0n })
        .pipe(Stream.runDrain, Effect.exit);
      yield* Effect.gen(function* () {
        for (const inner of [
          Transport.fromChains(1).pipe(Layer.provide(Transport.chains([quiet]))),
          Transport.layer(quiet),
        ]) {
          assert.deepStrictEqual(
            yield* head.pipe(Effect.provide(inner)),
            Option.some(mainnet.at()),
          );
          // this node has no filters: that it is asked for one is what is looked at
          yield* logs.pipe(Effect.provide(inner));
        }
        assert.strictEqual(asked.count, 0);
        assert.strictEqual(mainnet.count("eth_newFilter"), 2);

        // what a program pushes with over a transport of its own still counts
        yield* head.pipe(Effect.provideService(Transport.Transport, mainnet.transport));
        assert.strictEqual(asked.count, 1);
      }).pipe(Effect.provide(Transport.layer(chain(8453).pipe(Transport.fromLayer(layer)))));
    }),
  );

  it.effect("fails the layer for a chain that is not in the list", () =>
    Effect.gen(function* () {
      const none = yield* Effect.flip(
        Effect.provide(Heights, heights.pipe(Layer.provide(Transport.fromChains(1)))).pipe(
          Effect.provide(Transport.chains([])),
        ),
      );
      assert.strictEqual(
        none.message,
        "No transport was given for chain 1: Transport.chains has no chain",
      );
      const { Chains } = twoChains();
      const exit = yield* Effect.exit(
        Effect.provide(Heights, heights.pipe(Layer.provide(Transport.fromChains(10)))).pipe(
          Effect.provide(Chains),
        ),
      );
      assert.deepStrictEqual(
        exit,
        Exit.fail(
          new Transport.UnknownChain({
            chainId: 10,
            message:
              "No transport was given for chain 10: Transport.chains has Chain 1 (chain 1), Chain 8453 (chain 8453)",
          }),
        ),
      );
    }),
  );

  it.effect("a name and two balances: four requests, and six when the names have a node", () =>
    Effect.gen(function* () {
      let gateways = 0;
      const http = MockFetch.make(() => {
        gateways++;
        return Effect.die("no gateway is asked");
      });
      /** What the nodes of mainnet and Base are asked, with the names on the transport given. */
      const asked = Effect.fnUntraced(function* (
        namesOn: (
          mainnet: Transport.Connected<never>,
        ) => Layer.Layer<Transport.Transport, Transport.UnknownChain, Transport.Chains>,
      ) {
        const [one, two] = [1, 8453].map((chainId) =>
          FakeNode.make({ chainId, contract: token }),
        ) as [ReturnType<typeof FakeNode.make>, ReturnType<typeof FakeNode.make>];
        const reaching = (node: typeof one) =>
          // built anew by whoever builds it, as an HTTP transport is
          Transport.fromLayer(Layer.sync(Transport.Transport)(() => ({ ...node.transport })));
        const mainnet = ethereum.pipe(reaching(one));
        const base = chain(8453, { contracts: multicall3(0n) }).pipe(reaching(two));
        const [, onMainnet, onBase] = yield* Effect.all(
          [
            // this node has no resolver: it is asked for the name, and there is none
            Effect.exit(Ens.name(me)),
            Erc20(USDC).balanceOf(me).pipe(Transport.on(1)),
            Erc20(USDC).balanceOf(me).pipe(Transport.on(8453)),
          ],
          { concurrency: "unbounded" },
        ).pipe(
          Effect.provide(
            Ens.layer().pipe(
              Layer.provide(namesOn(mainnet)),
              Layer.provideMerge(Transport.chains([mainnet, base])),
              Layer.provide(http),
            ),
          ),
        );
        assert.deepStrictEqual([onMainnet, onBase], [1_500_000n, 1_500_000n]);
        assert.strictEqual(gateways, 0);
        return [one, two].map((node) => node.requests.map(({ method }) => method));
      });

      // the name and the balance of mainnet leave as one `eth_call`
      assert.deepStrictEqual(yield* asked(Transport.fromChains), [
        ["eth_chainId", "eth_call"],
        ["eth_chainId", "eth_call"],
      ]);
      const apart = yield* asked((mainnet) => Transport.bare(mainnet));
      assert.deepStrictEqual(
        apart.map((methods) => methods.length),
        [4, 2],
      );
    }),
  );
});
