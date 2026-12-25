import { assert, describe, it } from "@effect/vitest";
import { Deferred, Effect, Exit, Fiber, Layer, type Scope } from "effect";
import { TestClock } from "effect/testing";
import { Abi, type Address, Call, Eip1193, Erc20, Fn, Transport } from "../../../src/index.ts";
import { Caching, type Memory } from "../../../src/call/cache/configuration.ts";
import { TestWallet } from "../../../src/testing.ts";
import * as FakeNode from "../fakeNode.ts";
import { machine, me, ran, wire } from "./machines.ts";

const AT = "0x00000000000000000000000000000000000000a1" as Address.Address;

/** A function that returns its argument, under the rule given: a definition of its own each time. */
const echo = (cache?: Fn.Cache<bigint, Fn.Failure<never>>) =>
  Fn.view<[value: bigint]>()("echo", {
    inputs: [Abi.uint256],
    output: Abi.uint256,
    ...(cache !== undefined && { cache }),
  });

const forever = { timeToLive: "Infinity" } as const;

/** The registry of a `Call.caching` layer. */
const registryOf = (layer: Layer.Layer<never>) =>
  Effect.provide(
    Effect.gen(function* () {
      return (yield* Caching).registry;
    }),
    layer,
  );

/** A store in memory that says what it was asked and given. */
const recording = () => {
  const asked: Array<string> = [];
  const written: Array<string> = [];
  const store: Call.Store = {
    get: (key) => Effect.sync(() => void asked.push(key)),
    set: (key) => Effect.sync(() => void written.push(key)),
  };
  return { asked, written, store };
};

describe("Call.dehydrate leaves out", () => {
  it.effect("a kept revert, of a function with no outputs, whose answer of none would encode", () =>
    Effect.gen(function* () {
      const fn = Fn.view()("ping", {
        inputs: [],
        // a function rule that keeps a revert too
        cache: { timeToLive: () => "1 hour" },
      });
      const server = machine({ contract: () => ({ revert: "0x1234" }) });
      const [first, second, sent] = yield* server.run(
        Effect.all([Effect.exit(fn().at(AT)), Effect.exit(fn().at(AT)), Call.dehydrate]),
      );
      assert.isTrue(Exit.isFailure(first) && Exit.isFailure(second));
      // kept: asked once
      assert.strictEqual(ran(server.node), 1);
      assert.deepStrictEqual(sent, {});
    }),
  );

  it.effect("a read on its way", () =>
    Effect.gen(function* () {
      const held = yield* Deferred.make<void>();
      const server = machine({ before: () => Deferred.await(held) });
      const read = echo(forever)(1n).at(AT);
      const reading = yield* Effect.forkChild(server.run(read));
      // the request has left, and waits for the node
      yield* Effect.yieldNow;
      yield* Effect.yieldNow;
      assert.strictEqual(server.node.count("eth_call"), 1);
      assert.deepStrictEqual(yield* server.run(Call.dehydrate), {});
      yield* Deferred.succeed(held, undefined);
      yield* Fiber.join(reading);
      assert.strictEqual(Object.keys(yield* server.run(Call.dehydrate)).length, 1);
    }),
  );

  it.effect("a key at a block hash", () =>
    Effect.gen(function* () {
      const server = machine();
      const blockHash = server.node.chain.at(3).hash;
      const read = echo({ timeToLive: "1 minute" })(1n).at(AT);
      const sent = yield* server.run(
        Effect.andThen(read.pipe(Call.block({ blockHash })), Call.dehydrate),
      );
      assert.deepStrictEqual(sent, {});
      // and the same read at latest is there
      const later = yield* server.run(Effect.andThen(read, Call.dehydrate));
      assert.deepStrictEqual(
        Object.keys(later).map((key) => key.split(":")[1]),
        ["latest"],
      );
    }),
  );

  it.effect("an unshared memory, and a transport without a chain", () =>
    Effect.gen(function* () {
      const read = echo(forever)(1n).at(AT);
      const apart = machine({ caching: Call.caching({ shared: false }) });
      assert.deepStrictEqual(yield* apart.run(Effect.andThen(read, Call.dehydrate)), {});
      const node = FakeNode.make();
      const caching = Call.caching({});
      const sent = yield* Effect.andThen(read, Call.dehydrate).pipe(
        Effect.provide(caching),
        node.provide,
      );
      assert.strictEqual(ran(node), 1);
      assert.deepStrictEqual(sent, {});
    }),
  );

  it.effect(
    "a wallet given for no chain",
    () =>
      Effect.gen(function* () {
        const node = FakeNode.make({ contract: () => FakeNode.word(6) });
        const { provider } = yield* TestWallet.make({ accounts: [me] }).pipe(
          Effect.provideService(Transport.Transport, node.transport),
        );
        const caching = Call.caching({});
        const sent = yield* Effect.andThen(Erc20(AT).decimals(), Call.dehydrate).pipe(
          Effect.provide(Layer.merge(caching, Eip1193.layer(provider))),
        );
        assert.strictEqual(ran(node), 1);
        assert.deepStrictEqual(sent, {});
      }).pipe(Effect.scoped) as Effect.Effect<void, unknown, Scope.Scope>,
  );

  it.effect("Fn.firstOf, kept for good", () =>
    Effect.gen(function* () {
      const asset = Fn.view()("asset", { inputs: [], output: Abi.address });
      const underlying = Fn.view()("underlying", { inputs: [], output: Abi.address });
      const assetOf = Fn.firstOf([asset, underlying], { cache: forever });
      const server = machine({ contract: () => FakeNode.word(0xa1) });
      const [kept, sent] = yield* server.run(
        Effect.andThen(assetOf().at(AT), Effect.all([assetOf().at(AT), Call.dehydrate])),
      );
      assert.strictEqual(kept, AT);
      // both asked together once, then kept
      assert.strictEqual(ran(server.node), 2);
      assert.deepStrictEqual(sent, {});
    }),
  );

  it.effect("an answer past its end that no read touched since, and in Call.recorded too", () =>
    Effect.gen(function* () {
      const server = machine();
      const [recorded] = yield* server.run(
        Call.recorded(
          Effect.andThen(echo({ timeToLive: "1 minute" })(1n).at(AT), TestClock.adjust("1 minute")),
        ),
      );
      assert.deepStrictEqual(recorded, {});
      assert.deepStrictEqual(yield* server.run(Call.dehydrate), {});
    }),
  );

  it.effect("a function whose rule keeps nothing", () =>
    Effect.gen(function* () {
      const server = machine();
      const sent = yield* server.run(
        Effect.andThen(echo({ timeToLive: 0 })(1n).at(AT), Call.dehydrate),
      );
      assert.deepStrictEqual(sent, {});
    }),
  );

  it.effect("an entry hydrated and not read", () =>
    Effect.gen(function* () {
      const fn = echo(forever);
      const first = machine();
      const sent = wire(
        yield* first.run(
          Effect.andThen(Effect.all([fn(1n).at(AT), fn(2n).at(AT)]), Call.dehydrate),
        ),
      );
      assert.strictEqual(Object.keys(sent).length, 2);
      // a server that hydrates both and renders one sends one
      const second = machine();
      const again = yield* second.run(
        Effect.gen(function* () {
          yield* Call.hydrate(sent);
          yield* fn(1n).at(AT);
          return yield* Call.dehydrate;
        }),
      );
      assert.strictEqual(second.since().calls, 0);
      assert.deepStrictEqual(Object.keys(again), Object.keys(sent).slice(0, 1));
    }),
  );
});

describe("a value that does not come back the same", () => {
  /** A type of the program's own that decodes, and refuses to encode. */
  const oneWay = Abi.uint256.pipe(
    Abi.map({
      decode: (value: bigint) => ({ value }),
      encode: (wrapped: { readonly value: bigint }): bigint => {
        throw new Error(`one way: ${wrapped.value}`);
      },
    }),
  );
  const wrapped = Fn.view()("wrapped", { inputs: [], output: oneWay, cache: forever });
  const plain = echo(forever);

  it.effect("is left out: Call.dehydrate gives the other entries, and does not die", () =>
    Effect.gen(function* () {
      const server = machine({ contract: () => FakeNode.word(5) });
      const sent = yield* server.run(
        Effect.andThen(Effect.all([wrapped().at(AT), plain(5n).at(AT)]), Call.dehydrate),
      );
      const key = yield* Call.cacheKey(plain(5n).at(AT));
      assert.deepStrictEqual(sent, { [`10:${key}`]: { answer: FakeNode.word(5), at: 0 } });
    }),
  );

  it.effect("is left out: Call.recorded gives the result of its effect and the other entries", () =>
    Effect.gen(function* () {
      const server = machine({ contract: () => FakeNode.word(5) });
      const [sent, result] = yield* server.run(
        Effect.all([wrapped().at(AT), plain(5n).at(AT)]).pipe(Call.recorded),
      );
      assert.deepStrictEqual(result, [{ value: 5n }, 5n]);
      const key = yield* Call.cacheKey(plain(5n).at(AT));
      assert.deepStrictEqual(sent, { [`10:${key}`]: { answer: FakeNode.word(5), at: 0 } });
    }),
  );

  /** A type whose encoding gives bytes its decoding throws on: above 10, and it adds 100. */
  const throwsBack = Abi.uint256.pipe(
    Abi.map({
      decode: (value: bigint) => {
        if (value > 10n) throw new Error(`no more than 10: ${value}`);
        return value;
      },
      encode: (value: bigint) => value + 100n,
    }),
  );
  const shifted = Fn.view()("shifted", { inputs: [], output: throwsBack, cache: forever });

  it.effect(
    "whose bytes throw when decoded back is left out: Call.dehydrate gives the other entries, and does not die",
    () =>
      Effect.gen(function* () {
        const server = machine({ contract: () => FakeNode.word(5) });
        const sent = yield* server.run(
          Effect.andThen(Effect.all([shifted().at(AT), plain(5n).at(AT)]), Call.dehydrate),
        );
        const key = yield* Call.cacheKey(plain(5n).at(AT));
        assert.deepStrictEqual(sent, { [`10:${key}`]: { answer: FakeNode.word(5), at: 0 } });
      }),
  );

  it.effect(
    "whose bytes throw when decoded back is left out: Call.recorded gives the result of its effect and the other entries",
    () =>
      Effect.gen(function* () {
        const server = machine({ contract: () => FakeNode.word(5) });
        const [sent, result] = yield* server.run(
          Effect.all([shifted().at(AT), plain(5n).at(AT)]).pipe(Call.recorded),
        );
        assert.deepStrictEqual(result, [5n, 5n]);
        const key = yield* Call.cacheKey(plain(5n).at(AT));
        assert.deepStrictEqual(sent, { [`10:${key}`]: { answer: FakeNode.word(5), at: 0 } });
      }),
  );
});

describe("one key in two memories: a function and its twin by Fn.rules", () => {
  const rules: ReadonlyArray<readonly [string, Fn.Cache<bigint, Fn.Failure<never>>]> = [
    ["an hour and 10 seconds: the earlier end", { timeToLive: "1 hour" }],
    ["for good and 10 seconds: an end over none", { timeToLive: () => "Infinity" }],
  ];
  for (const [name, rule] of rules) {
    it.effect(`${name}, whichever is read first`, () =>
      Effect.gen(function* () {
        const fn = echo(rule);
        const twin = Fn.rules(fn, { cache: { timeToLive: "10 seconds" } });
        for (const order of [
          [fn, twin],
          [twin, fn],
        ]) {
          const server = machine();
          const sent = yield* server.run(
            Effect.andThen(
              Effect.forEach(order, (each) => each(1n).at(AT)),
              Call.dehydrate,
            ),
          );
          assert.deepStrictEqual(
            Object.values(sent).map(({ until }) => until),
            [10_000],
          );
        }
      }),
    );
  }
});

describe("where there is no WeakRef", () => {
  it.effect("a ruled read succeeds, Call.dehydrate gives nothing, Call.recorded is whole", () =>
    Effect.gen(function* () {
      const global = globalThis as { WeakRef?: unknown };
      const saved = global.WeakRef;
      delete global.WeakRef;
      const outcome = yield* Effect.exit(
        Effect.gen(function* () {
          const server = machine({ contract: () => FakeNode.word(6) });
          const decimals = yield* server.run(Erc20.decimals().at(AT));
          const sent = yield* server.run(Call.dehydrate);
          const [recorded] = yield* server.run(plain(6n).at(AT).pipe(Call.recorded));
          return { decimals, sent, recorded };
        }),
      );
      global.WeakRef = saved;
      const { decimals, sent, recorded } = yield* outcome;
      assert.strictEqual(decimals, 6);
      assert.deepStrictEqual(sent, {});
      assert.deepStrictEqual(Object.values(recorded), [{ answer: FakeNode.word(6), at: 0 }]);
    }),
  );

  const plain = echo(forever);
});

describe("Call.dehydrate keeps", () => {
  it.effect(
    "a function under Call.rule(fn, { store: false }): dehydrated and hydrated as any other, the store never asked for it",
    () =>
      Effect.gen(function* () {
        const fn = echo({ timeToLive: "1 minute" });
        const layer = () => {
          const kept = recording();
          return {
            kept,
            caching: Call.caching({
              store: Effect.succeed(kept.store),
              functions: [Call.rule(fn, { store: false })],
            }),
          };
        };
        const there = layer();
        const server = machine({ caching: there.caching });
        const sent = yield* server.run(Effect.andThen(fn(7n).at(AT), Call.dehydrate));
        assert.strictEqual(Object.keys(sent).length, 1);
        const here = layer();
        const browser = machine({ caching: here.caching });
        assert.strictEqual(
          yield* browser.run(Effect.andThen(Call.hydrate(wire(sent)), fn(7n).at(AT))),
          7n,
        );
        assert.strictEqual(browser.since().calls, 0);
        assert.deepStrictEqual(
          [there.kept.asked, there.kept.written, here.kept.asked, here.kept.written],
          [[], [], [], []],
        );
      }),
  );

  it.effect("what every chain's memories hold, each key prefixed with its chain", () =>
    Effect.gen(function* () {
      const caching = Call.caching({});
      const ten = machine({ caching });
      const eleven = machine({ caching, chainId: 11 });
      const read = echo(forever)(1n).at(AT);
      yield* ten.run(read);
      const sent = yield* eleven.run(Effect.andThen(read, Call.dehydrate));
      assert.deepStrictEqual(
        Object.keys(sent).map((key) => key.split(":")[0]),
        ["10", "11"],
      );
    }),
  );
});

describe("Call.recorded", () => {
  const fn = echo({ timeToLive: "1 minute" });
  const byValue = (a: bigint, b: bigint) => (a < b ? -1 : a > b ? 1 : 0);
  const keysOf = (dehydrated: Call.Dehydrated) =>
    Object.keys(dehydrated).map((key) => BigInt(`0x${key.slice(-64)}`));

  it.effect("what its reads got, and nothing a sibling fiber read", () =>
    Effect.gen(function* () {
      const server = machine();
      const [[dehydrated, value]] = yield* server.run(
        Effect.all([Call.recorded(fn(1n).at(AT)), fn(2n).at(AT)], { concurrency: "unbounded" }),
      );
      assert.strictEqual(value, 1n);
      assert.deepStrictEqual(keysOf(dehydrated), [1n]);
    }),
  );

  it.effect("a read answered from memory during it", () =>
    Effect.gen(function* () {
      const server = machine();
      yield* server.run(fn(1n).at(AT));
      const [dehydrated] = yield* server.run(Call.recorded(fn(1n).at(AT)));
      assert.strictEqual(ran(server.node), 1);
      assert.deepStrictEqual(keysOf(dehydrated), [1n]);
    }),
  );

  it.effect("the reads inside Call.all, and those of a forked child", () =>
    Effect.gen(function* () {
      const server = machine();
      const [dehydrated] = yield* server.run(
        Call.recorded(
          Effect.gen(function* () {
            yield* Call.all([fn(1n).at(AT), fn(2n).at(AT)]);
            const child = yield* Effect.forkChild(fn(3n).at(AT));
            return yield* Fiber.join(child);
          }),
        ),
      );
      assert.deepStrictEqual(keysOf(dehydrated).sort(byValue), [1n, 2n, 3n]);
    }),
  );

  it.effect("a failure of the effect is its failure", () =>
    Effect.gen(function* () {
      const server = machine();
      const exit = yield* Effect.exit(
        server.run(Call.recorded(Effect.andThen(fn(1n).at(AT), Effect.fail("broken" as const)))),
      );
      assert.deepStrictEqual(exit, Exit.fail("broken" as const));
    }),
  );

  it.effect("nested: the outer has what the inner recorded", () =>
    Effect.gen(function* () {
      const server = machine();
      const [outer, [inner]] = yield* server.run(
        Call.recorded(Effect.andThen(fn(1n).at(AT), Call.recorded(fn(2n).at(AT)))),
      );
      assert.deepStrictEqual(keysOf(inner), [2n]);
      assert.deepStrictEqual(keysOf(outer).sort(byValue), [1n, 2n]);
    }),
  );

  it.effect(
    "an unshared memory and Fn.firstOf are left out; a read with no rule at latest too",
    () =>
      Effect.gen(function* () {
        const asset = Fn.view()("asset", { inputs: [], output: Abi.address });
        const underlying = Fn.view()("underlying", { inputs: [], output: Abi.address });
        const assetOf = Fn.firstOf([asset, underlying], { cache: forever });
        const server = machine({
          contract: () => FakeNode.word(0xa1),
          caching: Call.caching({ functions: [Call.rule(fn, { shared: false })] }),
        });
        const [dehydrated] = yield* server.run(
          Call.recorded(Call.all([assetOf().at(AT), fn(1n).at(AT), echo()(2n).at(AT)])),
        );
        assert.deepStrictEqual(dehydrated, {});
      }),
  );
});

describe("what Call.dehydrate walks", () => {
  it.effect(
    "every memory shared by chain, by a WeakRef, none made for an unshared read: one whose rule keeps nothing, or with no rule read at a block hash, sends nothing",
    () =>
      Effect.gen(function* () {
        const caching = Call.caching({ functions: [] });
        const registry = yield* registryOf(caching);
        const server = machine({ caching });
        const blockHash = server.node.chain.at(3).hash;
        const shared = echo(forever);
        const nothing = echo({ timeToLive: 0 });
        const ruleless = echo();
        yield* server.run(
          Effect.all([
            shared(1n).at(AT),
            nothing(2n).at(AT),
            ruleless(1n).at(AT).pipe(Call.block({ blockHash })),
          ]),
        );
        const apart = machine({
          caching: Call.caching({ shared: false }),
        });
        yield* apart.run(shared(1n).at(AT));
        const refs = [...registry.kept];
        assert.isTrue(refs.every((ref) => ref instanceof WeakRef));
        assert.deepStrictEqual(
          refs.map((ref) => (ref.deref() as Memory).fn),
          [shared, nothing, ruleless],
        );
        assert.strictEqual(Object.keys(yield* server.run(Call.dehydrate)).length, 1);
      }),
  );

  it.effect(
    "the walk removes a ref whose memory is gone, and so does an adding that brings the set to a power of two",
    () =>
      Effect.gen(function* () {
        const caching = Call.caching({});
        const registry = yield* registryOf(caching);
        const gone = () => registry.kept.add({ deref: () => undefined });
        const alive = () => [...registry.kept].filter((ref) => ref.deref() !== undefined).length;
        gone();
        const server = machine({ caching });
        yield* server.run(Call.dehydrate);
        assert.strictEqual(registry.kept.size, 0);

        const kept = () => server.run(echo(forever)(1n).at(AT));
        yield* kept();
        yield* kept();
        // one gone: the adding that makes four sweeps it
        gone();
        yield* kept();
        assert.deepStrictEqual([registry.kept.size, alive()], [3, 3]);
        // one gone again: the addings that make five to seven keep it, the one that makes eight
        // sweeps it
        gone();
        yield* kept();
        yield* kept();
        yield* kept();
        assert.deepStrictEqual([registry.kept.size, alive()], [7, 6]);
        yield* kept();
        assert.deepStrictEqual([registry.kept.size, alive()], [7, 7]);
      }),
  );
});
