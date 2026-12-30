import { assert, describe, it } from "@effect/vitest";
import {
  Cache,
  Deferred,
  Effect,
  Exit,
  Fiber,
  type Layer,
  MutableHashMap,
  Option,
  References,
} from "effect";
import { TestClock } from "effect/testing";
import { Abi, type Address, Call, Fn } from "../../../src/index.ts";
import * as FakeNode from "../fakeNode.ts";
import { Caching } from "../../../src/call/cache/configuration.ts";
import { machine, wire } from "./machines.ts";

const AT = "0x00000000000000000000000000000000000000a1" as Address.Address;

/** A function that returns its argument, under the rule given: a definition of its own each time. */
const echo = (cache?: Fn.Cache<bigint, Fn.Failure<never>>) =>
  Fn.view<[value: bigint]>()("echo", {
    inputs: [Abi.uint256],
    outputs: Abi.uint256,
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

/** The registry of a `Call.caching` layer. */
const registryOf = (layer: Layer.Layer<never>) =>
  Effect.provide(
    Effect.gen(function* () {
      return (yield* Caching).registry;
    }),
    layer,
  );

/** The key with its chain a browser on chain 10 looks for, for `minute(7n)`. */
const keyOf = Effect.map(Call.cacheKey(minute(7n).at(AT)), (key) => `10:${key}`);

const word7 = FakeNode.word(7);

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
      const asset = Fn.view("asset", { outputs: Abi.address, cache: forever });
      const underlying = Fn.view("underlying", { outputs: Abi.address });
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
          { answer: [] },
          { answer: {} },
          { answer: null },
          // no bytes, for a function with an output
          { answer: "0x" },
          // the length of a word, and no hex
          { answer: `0x${"zz".repeat(32)}` },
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

describe("what Call.hydrate is given", () => {
  it.effect(
    "an entry for a key on its way is skipped: after the answer of the node ends, the node is asked",
    () =>
      Effect.gen(function* () {
        const held = yield* Deferred.make<void>();
        let hold = true;
        const browser = browserOf({
          before: () => (hold ? Deferred.await(held) : Effect.void),
        });
        const where = yield* browser.run(keyOf);
        const reading = yield* Effect.forkChild(browser.run(minute(7n).at(AT)));
        yield* Effect.yieldNow;
        yield* Effect.yieldNow;
        assert.strictEqual(browser.node.count("eth_call"), 1);
        yield* browser.run(Call.hydrate({ [where]: { answer: FakeNode.word(7) } }));
        hold = false;
        yield* Deferred.succeed(held, undefined);
        assert.strictEqual(yield* Fiber.join(reading), 99n);
        yield* TestClock.adjust("61 seconds");
        browser.since();
        assert.strictEqual(yield* browser.run(minute(7n).at(AT)), 99n);
        assert.strictEqual(browser.since().calls, 1);
      }),
  );

  it.effect("an entry for a key kept is skipped: after Cache.invalidate, the node is asked", () =>
    Effect.gen(function* () {
      const browser = browserOf();
      const where = yield* browser.run(keyOf);
      assert.strictEqual(yield* browser.run(minute(7n).at(AT)), 99n);
      yield* browser.run(Call.hydrate({ [where]: { answer: FakeNode.word(7), until: 3_600_000 } }));
      const cache = yield* browser.run(Call.cacheOf(minute));
      yield* Cache.invalidate(cache, where.slice(3));
      browser.since();
      assert.strictEqual(yield* browser.run(minute(7n).at(AT)), 99n);
      assert.strictEqual(browser.since().calls, 1);
    }),
  );

  it.effect("run twice with two keys: both are kept", () =>
    Effect.gen(function* () {
      const browser = browserOf();
      const seven = yield* browser.run(keyOf);
      const eight = `10:${yield* Call.cacheKey(minute(8n).at(AT))}`;
      yield* browser.run(Call.hydrate({ [seven]: { answer: FakeNode.word(7), until: 30_000 } }));
      yield* browser.run(Call.hydrate({ [eight]: { answer: FakeNode.word(8) } }));
      assert.deepStrictEqual(
        yield* browser.run(Effect.all([minute(7n).at(AT), minute(8n).at(AT)])),
        [7n, 8n],
      );
      assert.strictEqual(browser.since().calls, 0);
    }),
  );

  it.effect("the entries held that ended are removed at the next Call.hydrate", () =>
    Effect.gen(function* () {
      const caching = Call.caching({});
      const browser = browserOf({ caching });
      const seven = yield* browser.run(keyOf);
      const eight = `10:${yield* Call.cacheKey(minute(8n).at(AT))}`;
      yield* browser.run(Call.hydrate({ [seven]: { answer: FakeNode.word(7), until: 10_000 } }));
      yield* TestClock.adjust("20 seconds");
      yield* browser.run(Call.hydrate({ [eight]: { answer: FakeNode.word(8) } }));
      const registry = yield* registryOf(caching);
      assert.deepStrictEqual([...registry.hydrated!.entries.keys()], [eight]);
    }),
  );

  it.effect("a value that is no object gives nothing, and does not die", () =>
    Effect.gen(function* () {
      const caching = Call.caching({});
      const browser = browserOf({ caching });
      for (const value of [null, undefined, 5, "0xab"]) {
        yield* browser.run(Call.hydrate(value as never));
      }
      const registry = yield* registryOf(caching);
      assert.strictEqual(registry.hydrated!.entries.size, 0);
    }),
  );

  // a page kept open while the server took another version, or the other way round
  it.effect.each<[name: string, sent: (key: string) => object]>([
    ["an entry whose answer has another name", (key: string) => ({ [key]: { value: word7 } })],
    ["an answer of another form", (key: string) => ({ [key]: { answer: { hex: word7 } } })],
    ["an entry that is a text", (key: string) => ({ [key]: word7 })],
    ["entries one level down", (key: string) => ({ entries: { [key]: { answer: word7 } } })],
    ["a time written as text", (key: string) => ({ [key]: { answer: word7, until: "30000" } })],
    ["a key of another form", (key: string) => ({ [`2|${key}`]: { answer: word7 } })],
  ])("%s, as another release may write it, is not served: the node is asked", ([, sent]) =>
    Effect.gen(function* () {
      const browser = browserOf();
      yield* browser.run(Call.hydrate(sent(yield* browser.run(keyOf)) as never));
      assert.strictEqual(yield* browser.run(minute(7n).at(AT)), 99n);
      assert.strictEqual(browser.since().calls, 1);
    }),
  );

  it.effect("a field that this release does not know changes nothing", () =>
    Effect.gen(function* () {
      const browser = browserOf();
      const key = yield* browser.run(keyOf);
      yield* browser.run(
        Call.hydrate({ version: 2, [key]: { answer: word7, block: "0x1" } } as never),
      );
      assert.strictEqual(yield* browser.run(minute(7n).at(AT)), 7n);
      assert.strictEqual(browser.since().calls, 0);
    }),
  );

  it.effect(
    "an older entry whose key became held leaves at the next Call.hydrate, of another key: after Cache.invalidate, the node is asked",
    () =>
      Effect.gen(function* () {
        const browser = browserOf();
        const seven = yield* browser.run(keyOf);
        const eight = `10:${yield* Call.cacheKey(minute(8n).at(AT))}`;
        yield* browser.run(Call.hydrate({ [seven]: { answer: FakeNode.word(7) } }));
        const cache = yield* browser.run(Call.cacheOf(minute));
        yield* Cache.set(cache, seven.slice(3), 5n);
        yield* browser.run(Call.hydrate({ [eight]: { answer: FakeNode.word(8) } }));
        yield* Cache.invalidate(cache, seven.slice(3));
        assert.strictEqual(yield* browser.run(minute(7n).at(AT)), 99n);
        assert.strictEqual(browser.since().calls, 1);
      }),
  );

  it.effect(
    "an entry for a key made held by Cache.set, then given again: after Cache.invalidate, the node is asked",
    () =>
      Effect.gen(function* () {
        const browser = browserOf();
        const seven = yield* browser.run(keyOf);
        yield* browser.run(Call.hydrate({ [seven]: { answer: FakeNode.word(7) } }));
        const cache = yield* browser.run(Call.cacheOf(minute));
        yield* Cache.set(cache, seven.slice(3), 5n);
        yield* browser.run(Call.hydrate({ [seven]: { answer: FakeNode.word(6) } }));
        yield* Cache.invalidate(cache, seven.slice(3));
        assert.strictEqual(yield* browser.run(minute(7n).at(AT)), 99n);
        assert.strictEqual(browser.since().calls, 1);
      }),
  );

  it.effect("a key whose kept answer has ended is not held: its entry is served", () =>
    Effect.gen(function* () {
      const browser = browserOf();
      const seven = yield* browser.run(keyOf);
      assert.strictEqual(yield* browser.run(minute(7n).at(AT)), 99n);
      yield* TestClock.adjust("2 minutes");
      browser.since();
      yield* browser.run(Call.hydrate({ [seven]: { answer: FakeNode.word(7) } }));
      assert.strictEqual(yield* browser.run(minute(7n).at(AT)), 7n);
      assert.strictEqual(browser.since().calls, 0);
    }),
  );

  it.effect("a key held on chain 11 does not remove an entry for chain 10", () =>
    Effect.gen(function* () {
      const caching = Call.caching({});
      const elsewhere = browserOf({ caching, chainId: 11 });
      assert.strictEqual(yield* elsewhere.run(minute(7n).at(AT)), 99n);
      const browser = browserOf({ caching });
      const seven = yield* browser.run(keyOf);
      yield* browser.run(Call.hydrate({ [seven]: { answer: FakeNode.word(7) } }));
      assert.strictEqual(yield* browser.run(minute(7n).at(AT)), 7n);
      assert.strictEqual(browser.since().calls, 0);
    }),
  );

  it.effect("an entry whose until is now is removed by the next Call.hydrate", () =>
    Effect.gen(function* () {
      const caching = Call.caching({});
      const browser = browserOf({ caching });
      const seven = yield* browser.run(keyOf);
      yield* browser.run(Call.hydrate({ [seven]: { answer: FakeNode.word(7), until: 10_000 } }));
      yield* TestClock.adjust("10 seconds");
      yield* browser.run(Call.hydrate({}));
      const registry = yield* registryOf(caching);
      assert.strictEqual(registry.hydrated!.entries.size, 0);
    }),
  );
});

describe("how long a hydrated answer is kept: as the rule keeps it since its node was asked, never past its until", () => {
  /** When the browser's memory of `fn` ends the answer under `key`; `None` when none is kept. */
  const endOf = (fn: Fn.Any, key: string) =>
    Effect.map(Call.cacheOf(fn), (cache) =>
      Option.map(MutableHashMap.get(cache.map, key), ({ expiresAt }) => expiresAt),
    );
  /** The key with its chain a browser on chain 10 looks for. */
  const sentKey = (read: Parameters<typeof Call.cacheKey>[0], options?: Call.ReadOptions) =>
    Effect.map(Call.cacheKey(read, options), (key) => `10:${key}`);

  it.effect("a browser rule of 10 seconds bounds an entry with an hour left", () =>
    Effect.gen(function* () {
      const sent = yield* sentForAnHour;
      const browser = browserOf({
        caching: Call.caching({ functions: [Call.rule(minute, { timeToLive: "10 seconds" })] }),
      });
      const key = (yield* browser.run(keyOf)).slice(3);
      yield* browser.run(Call.hydrate(sent));
      assert.strictEqual(yield* browser.run(minute(7n).at(AT)), 7n);
      assert.deepStrictEqual(yield* browser.run(endOf(minute, key)), Option.some(10_000));
      yield* TestClock.adjust("11 seconds");
      assert.strictEqual(yield* browser.run(minute(7n).at(AT)), 99n);
      assert.strictEqual(browser.since().calls, 1);
    }),
  );

  it.effect("a rule of the browser counts from when the server's node was asked", () =>
    Effect.gen(function* () {
      const browser = browserOf();
      const where = yield* browser.run(keyOf);
      const read = browser.run(minute(7n).at(AT));
      yield* TestClock.adjust("1 hour");
      const now = 3_600_000;
      // sent by a server that keeps it for an hour, or for good
      for (const until of [{ until: now + 60_000 }, {}]) {
        // 40 seconds old: 20 are left
        const entry = { answer: FakeNode.word(7), at: now - 40_000, ...until };
        yield* browser.run(Call.hydrate({ [where]: entry }));
        const [again] = yield* Call.recorded(read);
        assert.deepStrictEqual(again, { [where]: { ...entry, until: now + 20_000 } });
        yield* browser.run(Effect.flatMap(Call.cacheOf(minute), Cache.invalidateAll));
        assert.strictEqual(browser.since().calls, 0);
        // a minute old: the node is asked
        yield* browser.run(Call.hydrate({ [where]: { ...entry, at: now - 60_000 } }));
        assert.strictEqual(yield* read, 99n);
        assert.strictEqual(browser.since().calls, 1);
        yield* browser.run(Effect.flatMap(Call.cacheOf(minute), Cache.invalidateAll));
      }
    }),
  );

  it.effect("a browser whose clock is behind keeps it no longer than the server would", () =>
    Effect.gen(function* () {
      const browser = browserOf();
      const where = yield* browser.run(keyOf);
      const hour = 3_600_000;
      // asked just now, an hour ahead of the browser's clock: 30 seconds to live
      const entry = { answer: FakeNode.word(7), at: hour, until: hour + 30_000 };
      yield* browser.run(Call.hydrate({ [where]: entry }));
      const [again] = yield* Call.recorded(browser.run(minute(7n).at(AT)));
      assert.deepStrictEqual(again, { [where]: { ...entry, at: 0, until: 30_000 } });
    }),
  );

  it.effect("a rule (exit) => … that keeps nothing for the value serves it once", () =>
    Effect.gen(function* () {
      const once = echo({
        timeToLive: (exit) => (Exit.isSuccess(exit) && exit.value === 7n ? 0 : "1 minute"),
      });
      const browser = browserOf();
      const where = yield* browser.run(sentKey(once(7n).at(AT)));
      yield* browser.run(Call.hydrate({ [where]: { answer: FakeNode.word(7), until: 3_600_000 } }));
      assert.strictEqual(yield* browser.run(once(7n).at(AT)), 7n);
      assert.strictEqual(browser.since().calls, 0);
      assert.deepStrictEqual(yield* browser.run(endOf(once, where.slice(3))), Option.none());
      assert.strictEqual(yield* browser.run(once(7n).at(AT)), 99n);
      assert.strictEqual(browser.since().calls, 1);
    }),
  );

  it.effect('an "Infinity" rule with an entry that ends: asked at that end', () =>
    Effect.gen(function* () {
      const always = echo({ timeToLive: "Infinity" });
      const browser = browserOf();
      const where = yield* browser.run(sentKey(always(7n).at(AT)));
      yield* browser.run(Call.hydrate({ [where]: { answer: FakeNode.word(7), until: 30_000 } }));
      assert.strictEqual(yield* browser.run(always(7n).at(AT)), 7n);
      assert.deepStrictEqual(
        yield* browser.run(endOf(always, where.slice(3))),
        Option.some(30_000),
      );
      yield* TestClock.adjust("29 seconds");
      assert.strictEqual(yield* browser.run(always(7n).at(AT)), 7n);
      assert.strictEqual(browser.since().calls, 0);
      yield* TestClock.adjust("2 seconds");
      assert.strictEqual(yield* browser.run(always(7n).at(AT)), 99n);
      assert.strictEqual(browser.since().calls, 1);
    }),
  );

  it.effect(
    "a page recorded by a read that joined the taking sends its until, not the rule's",
    () =>
      Effect.gen(function* () {
        // the lookup of the first read yields at each step, and the second joins it one step later
        // each time: at one of them, before the entry is taken
        const slowly = Effect.provideService(References.MaxOpsBeforeYield, 1);
        for (let steps = 0; steps < 60; steps++) {
          const browser = browserOf();
          const where = yield* browser.run(keyOf);
          const entry = { [where]: { answer: FakeNode.word(7), at: 0, until: 30_000 } };
          yield* browser.run(Call.hydrate(entry));
          const read = minute(7n).at(AT);
          const later = Effect.repeat(Effect.yieldNow, { times: steps }).pipe(Effect.andThen(read));
          const [, [sent]] = yield* browser.run(
            Effect.all([slowly(read), Call.recorded(later)], { concurrency: "unbounded" }),
          );
          assert.deepStrictEqual(sent, entry, `joined after ${steps} steps`);
        }
      }),
  );

  it.effect("a read at a block hash of an entry with no until is kept for good", () =>
    Effect.gen(function* () {
      const browser = browserOf();
      const blockHash = browser.node.chain.at(3).hash;
      const read = minute(7n).at(AT).pipe(Call.block({ blockHash }));
      const where = yield* browser.run(sentKey(minute(7n).at(AT), { block: { blockHash } }));
      yield* browser.run(Call.hydrate({ [where]: { answer: FakeNode.word(7) } }));
      assert.strictEqual(yield* browser.run(read), 7n);
      assert.deepStrictEqual(
        yield* browser.run(endOf(minute, where.slice(3))),
        Option.some(undefined),
      );
      yield* TestClock.adjust("1 day");
      assert.strictEqual(yield* browser.run(read), 7n);
      assert.strictEqual(browser.since().calls, 0);
    }),
  );

  it.effect(
    "an entry Cache.set under the key while the taking's lookup runs keeps its own end, not the hydrated one",
    () =>
      Effect.gen(function* () {
        // one step at a time: stop once the entry is taken and the lookup has not ended
        let found = false;
        for (let steps = 0; steps < 200 && !found; steps++) {
          const caching = Call.caching({});
          const browser = browserOf({ caching });
          const where = yield* browser.run(keyOf);
          const key = where.slice(3);
          yield* browser.run(
            Call.hydrate({ [where]: { answer: FakeNode.word(7), until: 30_000 } }),
          );
          const reading = yield* Effect.forkChild(
            browser
              .run(minute(7n).at(AT))
              .pipe(Effect.provideService(References.MaxOpsBeforeYield, 1)),
            { startImmediately: true },
          );
          for (let step = 0; step < steps; step++) yield* Effect.yieldNow;
          const registry = yield* registryOf(caching);
          const taken = !registry.hydrated!.entries.has(where);
          if (!taken || reading.pollUnsafe() !== undefined) {
            yield* Fiber.interrupt(reading);
            continue;
          }
          found = true;
          const cache = yield* browser.run(Call.cacheOf(minute));
          yield* Cache.invalidate(cache, key);
          yield* Cache.set(cache, key, 5n);
          yield* Fiber.join(reading);
          assert.deepStrictEqual(yield* browser.run(endOf(minute, key)), Option.some(60_000));
        }
        assert.isTrue(found, "no step between the taking and the lookup's end");
      }),
  );

  it.effect(
    "the only caller of a read that took an entry is interrupted before the lookup ends: nothing is kept, and the next read asks the node and keeps its answer for the rule's time",
    () =>
      Effect.gen(function* () {
        // one step at a time: the point between the taking and the lookup's end is found by
        // interrupting after more and more steps
        let found = false;
        for (let steps = 0; steps < 200 && !found; steps++) {
          const caching = Call.caching({});
          const browser = browserOf({ caching });
          const where = yield* browser.run(keyOf);
          const key = where.slice(3);
          yield* browser.run(
            Call.hydrate({ [where]: { answer: FakeNode.word(7), until: 3_600_000 } }),
          );
          const reading = yield* Effect.forkChild(
            browser
              .run(minute(7n).at(AT))
              .pipe(Effect.provideService(References.MaxOpsBeforeYield, 1)),
            { startImmediately: true },
          );
          for (let step = 0; step < steps; step++) yield* Effect.yieldNow;
          const ended = reading.pollUnsafe();
          yield* Fiber.interrupt(reading);
          // read to its end: the point is behind
          assert.isUndefined(ended, `the read ended after ${steps} steps, before any interruption`);
          const registry = yield* registryOf(caching);
          const taken = !registry.hydrated!.entries.has(where);
          const kept = Option.isSome(yield* browser.run(endOf(minute, key)));
          if (!taken || kept) continue;
          found = true;
          yield* TestClock.adjust("10 seconds");
          assert.strictEqual(yield* browser.run(minute(7n).at(AT)), 99n);
          assert.strictEqual(browser.since().calls, 1);
          assert.deepStrictEqual(yield* browser.run(endOf(minute, key)), Option.some(70_000));
        }
        assert.isTrue(found, "no step between the taking and the lookup's end");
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
          yield* browser.run(endOf(minute, key.slice(3))),
          Option.some(10_000 + 60_000),
        );
        // Cache.get sees the same
        const cache = yield* browser.run(Call.cacheOf(minute));
        assert.strictEqual(yield* Cache.size(cache), 1);
      }),
  );
});
