import { assert, describe, it } from "@effect/vitest";
import { Cache, Deferred, Effect, Fiber, MutableHashMap, Option } from "effect";
import { TestClock } from "effect/testing";
import { Abi, type Address, Call, Fn } from "../../../src/index.ts";
import * as FakeNode from "../fakeNode.ts";
import { machine, wire } from "./machines.ts";

const AT = "0x00000000000000000000000000000000000000a1" as Address.Address;

/** A function that returns its argument, under the rule given: a definition of its own each time. */
const echo = (cache?: Fn.Cache<bigint, Fn.Failure<never>>) =>
  Fn.view<[value: bigint]>()("echo", {
    inputs: [Abi.uint256],
    output: Abi.uint256,
    ...(cache !== undefined && { cache }),
  });

/** Every contract of the browser's node answers 99: what was hydrated answers the argument. */
const browserOf = (options: Parameters<typeof machine>[0] = {}) =>
  machine({ contract: () => FakeNode.word(99), ...options });

const minute = echo({ timeToLive: "1 minute" });

/** What a server sends after reading `minute(7n)` under a rule of an hour: it ends at 1 h. */
const sentForAnHour = Effect.gen(function* () {
  const server = machine({
    caching: Call.caching({ functions: [Call.rule(minute, { timeToLive: "1 hour" })] }),
  });
  return wire(yield* server.run(Effect.andThen(minute(7n).at(AT), Call.dehydrate)));
});

/** The key with its chain a browser on chain 10 looks for, for `minute(7n)`. */
const keyOf = Effect.map(Call.keyOf(minute(7n).at(AT)), (key) => `10:${key}`);

describe("a read takes what was hydrated", () => {
  it.effect("fresh asks the node, keeps the new answer and drops the entry for good", () =>
    Effect.gen(function* () {
      const sent = yield* sentForAnHour;
      const browser = browserOf();
      yield* browser.run(Call.hydrate(sent));
      assert.strictEqual(yield* browser.run(minute(7n).at(AT).pipe(Call.fresh)), 99n);
      assert.strictEqual(yield* browser.run(minute(7n).at(AT)), 99n);
      assert.strictEqual(browser.since().calls, 1);
      // the new answer ends after the browser's minute: the node is asked, the hour's entry is gone
      yield* TestClock.adjust("61 seconds");
      assert.strictEqual(yield* browser.run(minute(7n).at(AT)), 99n);
      assert.strictEqual(browser.since().calls, 1);
    }),
  );

  it.effect("Call.uncached passes it by: it is there for the next read", () =>
    Effect.gen(function* () {
      const sent = yield* sentForAnHour;
      const browser = browserOf();
      yield* browser.run(Call.hydrate(sent));
      assert.strictEqual(yield* browser.run(minute(7n).at(AT).pipe(Call.uncached)), 99n);
      assert.strictEqual(browser.since().calls, 1);
      assert.strictEqual(yield* browser.run(minute(7n).at(AT)), 7n);
      assert.strictEqual(browser.since().calls, 0);
    }),
  );

  it.effect("nothing is served under Call.caching(false) or Call.rule(fn, false)", () =>
    Effect.gen(function* () {
      const sent = yield* sentForAnHour;
      for (const caching of [
        Call.caching(false),
        Call.caching({ functions: [Call.rule(minute, false)] }),
      ]) {
        const browser = browserOf({ caching });
        yield* browser.run(Call.hydrate(sent));
        const read = minute(7n).at(AT);
        assert.deepStrictEqual(yield* browser.run(Effect.all([read, read])), [99n, 99n]);
        assert.strictEqual(browser.since().calls, 2);
      }
    }),
  );

  it.effect("an unshared memory never looks", () =>
    Effect.gen(function* () {
      const sent = yield* sentForAnHour;
      const browser = browserOf({ caching: Call.caching({ shared: false }) });
      assert.strictEqual(
        yield* browser.run(Effect.andThen(Call.hydrate(sent), minute(7n).at(AT))),
        99n,
      );
      assert.strictEqual(browser.since().calls, 1);
    }),
  );

  it.effect("Fn.firstOf never looks, with an entry under the key of its first function", () =>
    Effect.gen(function* () {
      const forever = { timeToLive: "Infinity" } as const;
      const asset = Fn.view()("asset", { inputs: [], output: Abi.address, cache: forever });
      const underlying = Fn.view()("underlying", { inputs: [], output: Abi.address });
      const assetOf = Fn.firstOf([asset, underlying], { cache: forever });
      const server = machine({ contract: () => FakeNode.word(0xa1) });
      const sent = wire(yield* server.run(Effect.andThen(asset().at(AT), Call.dehydrate)));
      const browser = machine({ contract: () => FakeNode.word(0xb2) });
      yield* browser.run(Call.hydrate(sent));
      assert.strictEqual(
        yield* browser.run(assetOf().at(AT)),
        "0x00000000000000000000000000000000000000b2",
      );
      assert.strictEqual(browser.since().calls, 2);
      // the entry is still there, for the function it was sent for
      assert.strictEqual(yield* browser.run(asset().at(AT)), AT);
      assert.strictEqual(browser.since().calls, 0);
    }),
  );

  it.effect("under capacity: 0 it serves one read", () =>
    Effect.gen(function* () {
      const sent = yield* sentForAnHour;
      const browser = browserOf({ caching: Call.caching({ capacity: 0 }) });
      yield* browser.run(Call.hydrate(sent));
      assert.strictEqual(yield* browser.run(minute(7n).at(AT)), 7n);
      assert.strictEqual(yield* browser.run(minute(7n).at(AT)), 99n);
      assert.strictEqual(browser.since().calls, 1);
    }),
  );

  it.effect(
    "an entry past its end, of the wrong shape or whose bytes do not decode is dropped: the node is asked, the read does not fail",
    () =>
      Effect.gen(function* () {
        yield* TestClock.adjust("1 hour");
        const word = FakeNode.word(7);
        const now = 3_600_000;
        for (const entry of [
          { answer: word, until: now },
          { answer: word, until: now - 1 },
          { answer: word, until: String(now + 1000) },
          null,
          "0x07",
          {},
          { answer: 7 },
          { answer: "seven" },
          { answer: "0x7" },
          // one byte: no uint256
          { answer: "0x07" },
        ]) {
          const browser = browserOf();
          const key = yield* browser.run(keyOf);
          yield* browser.run(Call.hydrate({ [key]: entry } as never));
          assert.strictEqual(yield* browser.run(minute(7n).at(AT)), 99n, JSON.stringify(entry));
          assert.strictEqual(browser.since().calls, 1);
        }
        // and one with time left, for the same reads: served
        const browser = browserOf();
        const key = yield* browser.run(keyOf);
        yield* browser.run(Call.hydrate({ [key]: { answer: word, until: now + 1 } }));
        assert.strictEqual(yield* browser.run(minute(7n).at(AT)), 7n);
        assert.strictEqual(browser.since().calls, 0);
      }),
  );

  it.effect("a hydrated answer is not written to a store, and the store is not asked for it", () =>
    Effect.gen(function* () {
      const asked: Array<string> = [];
      const written: Array<string> = [];
      const store: Call.Store = {
        get: (key) => Effect.sync(() => void asked.push(key)),
        set: (key) => Effect.sync(() => void written.push(key)),
      };
      const sent = yield* sentForAnHour;
      const browser = browserOf({ caching: Call.caching({ store: Effect.succeed(store) }) });
      assert.strictEqual(
        yield* browser.run(Effect.andThen(Call.hydrate(sent), minute(7n).at(AT))),
        7n,
      );
      assert.deepStrictEqual([asked, written], [[], []]);
      // when it ends, the store is asked, then written with what the node answers
      yield* TestClock.adjust("2 hours");
      assert.strictEqual(yield* browser.run(minute(7n).at(AT)), 99n);
      assert.deepStrictEqual([asked.length, written.length], [1, 1]);
    }),
  );

  it.effect("two chains in one value, each served on its chain", () =>
    Effect.gen(function* () {
      const read = minute(7n).at(AT);
      const there = Call.caching({});
      const [ten, eleven] = yield* Effect.all([
        machine({ caching: there, contract: () => FakeNode.word(10) }).run(read),
        machine({ caching: there, chainId: 11, contract: () => FakeNode.word(11) }).run(
          Effect.andThen(read, Call.dehydrate),
        ),
      ]);
      assert.strictEqual(ten, 10n);
      const sent = wire(eleven);
      const here = Call.caching({});
      const [a, b] = [browserOf({ caching: here }), browserOf({ caching: here, chainId: 11 })];
      yield* a.run(Call.hydrate(sent));
      assert.deepStrictEqual([yield* a.run(read), yield* b.run(read)], [10n, 11n]);
      assert.strictEqual(a.since().calls + b.since().calls, 0);
    }),
  );

  it.effect("Call.hydrate twice: the later entry of a key wins", () =>
    Effect.gen(function* () {
      const browser = browserOf();
      const key = yield* browser.run(keyOf);
      yield* browser.run(Call.hydrate({ [key]: { answer: FakeNode.word(1) } }));
      yield* browser.run(Call.hydrate({ [key]: { answer: FakeNode.word(2) } }));
      assert.strictEqual(yield* browser.run(minute(7n).at(AT)), 2n);
      assert.strictEqual(browser.since().calls, 0);
    }),
  );

  it.effect("an unshared memory looks under no chain: not even a key that names none", () =>
    Effect.gen(function* () {
      const browser = browserOf({ caching: Call.caching({ shared: false }) });
      const key = (yield* browser.run(keyOf)).slice(3);
      yield* browser.run(Call.hydrate({ [`undefined:${key}`]: { answer: FakeNode.word(7) } }));
      assert.strictEqual(yield* browser.run(minute(7n).at(AT)), 99n);
      assert.strictEqual(browser.since().calls, 1);
    }),
  );
});

describe("the time a hydrated answer has left", () => {
  /** When the browser's memory of `minute` ends the answer under `key`. */
  const endOf = (key: string) =>
    Effect.map(Call.cacheOf(minute), (cache) =>
      Option.map(MutableHashMap.get(cache.map, key), ({ expiresAt }) => expiresAt),
    );

  it.effect(
    "taken and kept in one step: a read interrupted as it starts leaves no time behind, and the next answer of the node is kept for the rule's time",
    () =>
      Effect.gen(function* () {
        const sent = yield* sentForAnHour;
        const browser = browserOf();
        const key = (yield* browser.run(keyOf)).slice(3);
        yield* browser.run(Call.hydrate(sent));
        const reading = yield* Effect.forkChild(browser.run(minute(7n).at(AT)), {
          startImmediately: true,
        });
        yield* Fiber.interrupt(reading);
        yield* TestClock.adjust("10 seconds");
        // served and kept with the entry's end, the hour of the server
        assert.strictEqual(yield* browser.run(minute(7n).at(AT)), 7n);
        assert.deepStrictEqual(yield* browser.run(endOf(key)), Option.some(3_600_000));
        // past it, the node is asked, and its answer kept a minute from then
        yield* TestClock.adjust("1 hour");
        assert.strictEqual(yield* browser.run(minute(7n).at(AT)), 99n);
        assert.deepStrictEqual(yield* browser.run(endOf(key)), Option.some(3_610_000 + 60_000));
        assert.strictEqual(browser.since().calls, 1);
      }),
  );

  it.effect(
    "the only caller of a read that took an entry, and asks the node, is interrupted: the next read asks the node and keeps its answer for the rule's time",
    () =>
      Effect.gen(function* () {
        const held = yield* Deferred.make<void>();
        let hold = true;
        const browser = browserOf({
          before: () => (hold ? Deferred.await(held) : Effect.void),
        });
        const key = yield* browser.run(keyOf);
        // a fresh read takes the entry, drops it, and waits for the node
        yield* browser.run(Call.hydrate({ [key]: { answer: FakeNode.word(7) } }));
        const reading = yield* Effect.forkChild(browser.run(minute(7n).at(AT).pipe(Call.fresh)));
        yield* Effect.yieldNow;
        yield* Effect.yieldNow;
        assert.strictEqual(browser.node.count("eth_call"), 1);
        yield* Fiber.interrupt(reading);
        hold = false;
        yield* TestClock.adjust("10 seconds");
        assert.strictEqual(yield* browser.run(minute(7n).at(AT)), 99n);
        assert.deepStrictEqual(
          yield* browser.run(endOf(key.slice(3))),
          Option.some(10_000 + 60_000),
        );
        // Cache.get sees the same
        const cache = yield* browser.run(Call.cacheOf(minute));
        assert.strictEqual(yield* Cache.size(cache), 1);
      }),
  );

  it.effect("a Cache.set after a taking keeps for the rule's time, not the entry's", () =>
    Effect.gen(function* () {
      const sent = yield* sentForAnHour;
      const browser = browserOf();
      const key = (yield* browser.run(keyOf)).slice(3);
      yield* browser.run(Call.hydrate(sent));
      assert.strictEqual(yield* browser.run(minute(7n).at(AT)), 7n);
      const other = yield* browser.run(Call.keyOf(minute(8n).at(AT)));
      const cache = yield* browser.run(Call.cacheOf(minute));
      yield* Cache.set(cache, other, 8n);
      assert.deepStrictEqual(yield* browser.run(endOf(key)), Option.some(3_600_000));
      assert.deepStrictEqual(yield* browser.run(endOf(other)), Option.some(60_000));
    }),
  );
});
