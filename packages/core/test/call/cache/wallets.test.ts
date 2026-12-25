import { assert, describe, it } from "@effect/vitest";
import { Cache, Effect, Fiber, Layer, type Scope } from "effect";
import { TestClock } from "effect/testing";
import { type Address, Call, Eip1193, Erc20, Transport } from "../../../src/index.ts";
import { TestWallet } from "../../../src/testing.ts";
import { callsOf } from "../aggregates.ts";
import * as FakeNode from "../fakeNode.ts";
import { chain, multicall3 } from "../../harness/chains.ts";
import { TOKEN } from "../reads.ts";

type Node = ReturnType<typeof FakeNode.make>;

const account = "0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed" as Address.Address;

/** How many calls a node ran, in all: an aggregate counts each call in it. */
const ran = (node: Node) => callsOf(node).reduce((sum, { calls }) => sum + (calls?.length ?? 1), 0);

/** A node whose every contract answers `value`, after a yield: reads issued together overlap. */
const answering = (value: number) =>
  FakeNode.make({ contract: () => FakeNode.word(value), before: () => Effect.yieldNow });

/**
 * The test wallet over the node `current` says, read each time: its user can move it to another
 * chain, and nothing says so.
 */
const walletOver = (current: { node: Node }): Effect.Effect<Eip1193.Provider, never, Scope.Scope> =>
  TestWallet.make({ accounts: [account] }).pipe(
    Effect.map(({ provider }) => provider),
    Effect.provideService(
      Transport.Transport,
      Transport.Transport.of({
        request: (method, params) =>
          Effect.suspend(() => current.node.transport.request(method, params)),
      }),
    ),
  );

const decimals = Erc20(TOKEN).decimals();

/** A function with a rule of a minute. */
const minute = Call.rule(Erc20.balanceOf, { timeToLive: "1 minute" });
const balance = Erc20(TOKEN).balanceOf(account);

const twice = <A, E, R>(read: Effect.Effect<A, E, R>) =>
  Effect.all([read, read], { concurrency: 1 });

const together = <A, E, R>(read: Effect.Effect<A, E, R>) =>
  Effect.all([read, read], { concurrency: "unbounded" });

const ten = chain(10, { contracts: multicall3(0n) });

describe("a wallet given for no chain keeps nothing by a rule", () => {
  it.effect(
    "Eip1193.layer: a rule of its definition, of the program or of a minute keeps nothing, and no read is shared on its way",
    () =>
      Effect.gen(function* () {
        const current = { node: answering(18) };
        const wallet = yield* walletOver(current);
        const direct = Layer.merge(Eip1193.bare(wallet), Call.direct);

        // "Infinity" on its definition: asked twice in a row
        yield* twice(decimals).pipe(Effect.provide(Eip1193.layer(wallet)));
        assert.strictEqual(ran(current.node), 2);
        // and with the program's own rule of "Infinity"
        const forever = Call.caching({
          functions: [Call.rule(Erc20.decimals, { timeToLive: "Infinity" })],
        });
        yield* twice(decimals).pipe(Effect.provide(forever), Effect.provide(Eip1193.layer(wallet)));
        assert.strictEqual(ran(current.node), 4);
        // a minute: asked twice in a row
        const minutes = Call.caching({ functions: [minute] });
        yield* twice(balance).pipe(Effect.provide(minutes), Effect.provide(Eip1193.layer(wallet)));
        assert.strictEqual(ran(current.node), 6);

        // two at once are two calls, with a reader that merges nothing
        yield* together(decimals).pipe(Effect.provide(direct));
        assert.strictEqual(ran(current.node), 8);
        yield* together(balance).pipe(Effect.provide(minutes), Effect.provide(direct));
        assert.strictEqual(ran(current.node), 10);
      }).pipe(Effect.scoped),
  );

  it.effect("Call.cacheOf gives that memory: a Cache.set keeps nothing", () =>
    Effect.gen(function* () {
      const current = { node: answering(18) };
      const wallet = yield* walletOver(current);
      // one transport for both: the memory is the transport's
      yield* Effect.gen(function* () {
        const cache = yield* Call.cacheOf(Erc20.decimals);
        const key = yield* Call.cacheKey(decimals);
        yield* Cache.set(cache, key, 6);
        assert.strictEqual(yield* decimals, 18);
        // nor does what the program asks of it: the rule of the definition is "Infinity"
        yield* twice(Cache.get(cache, key));
      }).pipe(Effect.provide(Eip1193.layer(wallet)));
      assert.strictEqual(ran(current.node), 3);
    }).pipe(Effect.scoped),
  );

  it.effect("at a block hash an answer is still kept: a hash is of one chain", () =>
    Effect.gen(function* () {
      const current = { node: answering(18) };
      const wallet = yield* walletOver(current);
      const at = { blockHash: current.node.chain.at(3).hash };
      yield* twice(decimals.pipe(Call.block(at))).pipe(Effect.provide(Eip1193.layer(wallet)));
      assert.strictEqual(ran(current.node), 1);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "its user moves it to another chain and nothing says so: the next read asks the node of that chain",
    () =>
      Effect.gen(function* () {
        const one = answering(6);
        const other = answering(18);
        const current = { node: one };
        const wallet = yield* walletOver(current);
        // one transport for both reads, as a program has
        yield* Effect.gen(function* () {
          assert.strictEqual(yield* decimals, 6);
          current.node = other;
          assert.strictEqual(yield* decimals, 18);
        }).pipe(Effect.provide(Eip1193.layer(wallet)));
        assert.strictEqual(ran(one), 1);
        assert.strictEqual(ran(other), 1);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "its user moves it while a read is on its way: the same read after it asks the chain it is on now",
    () =>
      Effect.gen(function* () {
        const one = FakeNode.make({
          contract: () => FakeNode.word(6),
          before: (method) => (method === "eth_call" ? Effect.sleep("2 seconds") : Effect.void),
        });
        const current = { node: one };
        const wallet = yield* walletOver(current);
        yield* Effect.gen(function* () {
          const before = yield* Effect.forkChild(decimals);
          yield* TestClock.adjust("1 second");
          current.node = answering(18);
          const after = yield* Effect.forkChild(decimals);
          yield* TestClock.adjust("1 second");
          assert.strictEqual(yield* Fiber.join(before), 6);
          assert.strictEqual(yield* Fiber.join(after), 18);
        }).pipe(Effect.provide(Layer.merge(Eip1193.bare(wallet), Call.direct)));
      }).pipe(Effect.scoped),
  );

  it.effect("given to a chain, it keeps as any transport of that chain: shared or not", () =>
    Effect.gen(function* () {
      // a memory of its own for each: the program's registry holds what chain 10 kept
      for (const caching of [Call.caching({}), Call.caching({ shared: false })]) {
        const current = { node: answering(18) };
        const wallet = yield* walletOver(current);
        const layer = Transport.layer(ten.pipe(Transport.eip1193(wallet)));
        yield* twice(decimals).pipe(Effect.provide(caching), Effect.provide(layer));
        assert.strictEqual(ran(current.node), 1);
      }
    }).pipe(Effect.scoped),
  );

  it.effect(
    "wrapped, it is of a chain: Transport.wrap, measured, fallback, weighted and custom keep",
    () =>
      Effect.gen(function* () {
        const counted = Transport.wrap({ request: (request, next) => next(request) });
        const wraps = [
          (w: Eip1193.Provider) => ten.pipe(Transport.eip1193(w), counted),
          (w: Eip1193.Provider) => ten.pipe(Transport.eip1193(w), Transport.measured),
          (w: Eip1193.Provider) => ten.pipe(Transport.fallback([Transport.eip1193(w)])),
          (w: Eip1193.Provider) => ten.pipe(Transport.weighted([[Transport.eip1193(w), 1]])),
          (w: Eip1193.Provider) =>
            ten.pipe(
              Transport.routed([Transport.eip1193(w)], (request, [only]) => only.request(request)),
            ),
        ];
        const counts: Array<number> = [];
        for (const wrapped of wraps) {
          const current = { node: answering(18) };
          const wallet = yield* walletOver(current);
          yield* twice(decimals).pipe(
            Effect.provide(Call.caching({})),
            Effect.provide(Transport.layer(wrapped(wallet))),
          );
          counts.push(ran(current.node));
        }
        assert.deepStrictEqual(counts, [1, 1, 1, 1, 1]);
      }).pipe(Effect.scoped),
  );

  it.effect("a transport that is no wallet, given for no chain, keeps in a memory of its own", () =>
    Effect.gen(function* () {
      const node = answering(18);
      yield* twice(decimals).pipe(
        Effect.provide(Call.direct),
        Effect.provideService(Transport.Transport, node.transport),
      );
      assert.strictEqual(ran(node), 1);
    }),
  );
});
