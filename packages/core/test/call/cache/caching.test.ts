import { assert, describe, it } from "@effect/vitest";
import { Cache, Cause, Context, Duration, Effect, Exit, Fiber, Layer } from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { TestClock } from "effect/testing";
import { Abi, Address, Call, Contract, Err, Fn, type Transport } from "../../../src/index.ts";
import { Caching } from "../../../src/call/cache/configuration.ts";
import { TypeId } from "../../../src/contract/internal/function.ts";
import { register } from "../../../src/internal/chain.ts";
import { callsOf } from "../aggregates.ts";
import * as FakeNode from "../fakeNode.ts";
import { chain, multicall3 } from "../../harness/chains.ts";
import { TOKEN } from "../reads.ts";

type Node = ReturnType<typeof FakeNode.make>;

/** How many calls the node ran, in all. */
const ran = (node: Node) => callsOf(node).reduce((sum, { calls }) => sum + (calls?.length ?? 1), 0);

/** A function that returns its argument, under the rule given: a definition of its own each time. */
const echo = (cache?: Fn.Cache<bigint, Fn.Failure<never>>) =>
  Fn.view<[value: bigint]>()("echo", {
    inputs: [Abi.uint256],
    outputs: Abi.uint256,
    ...(cache !== undefined && { cache }),
  });

/** A fake node given as chain 10, as `Transport.layer` gives a transport for a chain. */
const onChain = (options?: FakeNode.Options) => {
  const node = FakeNode.make(options);
  register(node.transport, chain(10, { contracts: multicall3(0n) }));
  return node;
};

const twice = <A, E, R>(read: Effect.Effect<A, E, R>) =>
  Effect.all([read, read], { concurrency: 1 });

describe("Call.caching and Call.rule", () => {
  it.effect("Call.rule takes the place of the definition, for every copy a contract makes", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      const fn = echo({ timeToLive: "Infinity" });
      const Token = Contract.make({ echo: fn });
      const off = Call.caching({ functions: [Call.rule(fn, false)] });
      yield* twice(Token(TOKEN).echo(1n)).pipe(Effect.provide(off), node.provide);
      assert.strictEqual(ran(node), 2);
      const minute = Call.caching({ functions: [Call.rule(fn, { timeToLive: "1 minute" })] });
      yield* twice(fn(1n).at(TOKEN)).pipe(Effect.provide(minute), node.provide);
      assert.strictEqual(ran(node), 3);
      yield* TestClock.adjust("1 minute");
      yield* fn(1n).at(TOKEN).pipe(Effect.provide(minute), node.provide);
      assert.strictEqual(ran(node), 4);
    }),
  );

  it.effect("capacity: the rule, then the definition, then Call.caching", () =>
    Effect.gen(function* () {
      /** Reads 1, 2, then 1 again: 3 calls with room for one answer, 2 with room for two. */
      const abA = (fn: ReturnType<typeof echo>, layer: Layer.Layer<never>) =>
        Effect.gen(function* () {
          const node = FakeNode.make();
          yield* Effect.all([fn(1n).at(TOKEN), fn(2n).at(TOKEN), fn(1n).at(TOKEN)], {
            concurrency: 1,
          }).pipe(Effect.provide(layer), node.provide);
          return ran(node);
        });
      const forever = echo({ timeToLive: "Infinity" });
      assert.strictEqual(yield* abA(forever, Call.caching({ capacity: 1 })), 3);
      assert.strictEqual(yield* abA(forever, Call.caching({})), 2);
      const roomy = echo({ timeToLive: "Infinity", capacity: 2 });
      assert.strictEqual(yield* abA(roomy, Call.caching({ capacity: 1 })), 2);
      const ruled = Call.caching({ capacity: 5, functions: [Call.rule(roomy, { capacity: 1 })] });
      assert.strictEqual(yield* abA(roomy, ruled), 3);
    }),
  );

  it.effect(
    "off is past the cache: Call.caching(false) and Call.rule(fn, false) keep nothing, and share no read on its way, at a block hash too",
    () =>
      Effect.gen(function* () {
        const fn = echo({ timeToLive: "Infinity" });
        for (const off of [
          Call.caching(false),
          Call.caching({ functions: [Call.rule(fn, false)] }),
        ]) {
          // on Call.direct, where the reader merges nothing itself, with a node that takes its time
          const slow = FakeNode.make({ before: () => Effect.yieldNow });
          const at = (read: Effect.Effect<bigint, unknown, Transport.Transport | Call.Reader>) =>
            Effect.all([read, read], { concurrency: "unbounded" }).pipe(
              Effect.provide(Layer.merge(off, Call.direct)),
              slow.provide,
            );
          yield* at(fn(1n).at(TOKEN));
          assert.strictEqual(slow.count("eth_call"), 2);
          yield* at(
            fn(1n)
              .at(TOKEN)
              .pipe(Call.block({ blockHash: slow.chain.at(3).hash })),
          );
          assert.strictEqual(slow.count("eth_call"), 4);
          yield* at(fn(1n).at(TOKEN));
          assert.strictEqual(slow.count("eth_call"), 6);
        }
      }),
  );

  it.effect("the inner Call.caching holds, whole", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      const read = echo({ timeToLive: "Infinity" })(1n).at(TOKEN);
      yield* twice(read).pipe(
        Effect.provide(Call.caching(false)),
        Effect.provide(Call.caching({})),
        node.provide,
      );
      assert.strictEqual(ran(node), 2);
    }),
  );

  it.effect("Fn.rules is a function with a memory of its own", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      const fn = echo({ timeToLive: "Infinity" });
      const other = Fn.rules(fn, { cache: { timeToLive: "Infinity" } });
      yield* fn(1n).at(TOKEN).pipe(node.provide);
      yield* other(1n).at(TOKEN).pipe(node.provide);
      assert.strictEqual(ran(node), 2);
      // and Contract.rules, the same for the functions it names
      const Ruled = Contract.rules(Contract.make({ echo: fn }), {
        echo: { cache: { timeToLive: "Infinity" } },
      });
      yield* twice(Ruled(TOKEN).echo(1n)).pipe(node.provide);
      assert.strictEqual(ran(node), 3);
    }),
  );
});

describe("where a memory lives", () => {
  it.effect("each Call.caching is a registry of its own, which no other sees", () =>
    Effect.gen(function* () {
      const node = onChain();
      const read = echo({ timeToLive: "Infinity" })(1n).at(TOKEN);
      const [one, two] = [Call.caching({}), Call.caching({})];
      yield* twice(read).pipe(Effect.provide(one), node.provide);
      yield* twice(read).pipe(Effect.provide(two), node.provide);
      assert.strictEqual(ran(node), 2);
      // the same layer, provided again, is the same memory
      yield* read.pipe(Effect.provide(one), node.provide);
      assert.strictEqual(ran(node), 2);
    }),
  );

  it.effect("one per chain, for every transport given with it", () =>
    Effect.gen(function* () {
      const [first, second] = [onChain(), onChain()];
      const read = echo({ timeToLive: "Infinity" })(1n).at(TOKEN);
      const shared = Call.caching({});
      yield* read.pipe(Effect.provide(shared), first.provide);
      yield* read.pipe(Effect.provide(shared), second.provide);
      assert.deepStrictEqual([ran(first), ran(second)], [1, 0]);
    }),
  );

  it.effect("one per transport with shared: false, and for a transport given for no chain", () =>
    Effect.gen(function* () {
      const read = echo({ timeToLive: "Infinity" })(1n).at(TOKEN);
      const [first, second] = [onChain(), onChain()];
      const apart = Call.caching({ shared: false });
      yield* read.pipe(Effect.provide(apart), first.provide);
      yield* read.pipe(Effect.provide(apart), second.provide);
      assert.deepStrictEqual([ran(first), ran(second)], [1, 1]);
      const [third, fourth] = [FakeNode.make(), FakeNode.make()];
      const shared = Call.caching({});
      yield* read.pipe(Effect.provide(shared), third.provide);
      yield* read.pipe(Effect.provide(shared), fourth.provide);
      assert.deepStrictEqual([ran(third), ran(fourth)], [1, 1]);
    }),
  );
});

/** A store in memory that says what it was asked. */
const recording = (
  options: { readonly failsGet?: boolean; readonly failsSet?: boolean } = {},
): {
  readonly entries: Map<string, string>;
  readonly asked: Array<string>;
  readonly written: Array<readonly [string, string, Duration.Duration]>;
  readonly store: Call.Store;
} => {
  const entries = new Map<string, string>();
  const asked: Array<string> = [];
  const written: Array<readonly [string, string, Duration.Duration]> = [];
  return {
    entries,
    asked,
    written,
    store: {
      get: (key) =>
        Effect.suspend(() => {
          asked.push(key);
          return options.failsGet ? Effect.fail("down") : Effect.succeed(entries.get(key));
        }),
      set: (key, value, timeToLive) =>
        Effect.suspend(() => {
          written.push([key, value, timeToLive]);
          if (options.failsSet) return Effect.fail("down");
          entries.set(key, value);
          return Effect.void;
        }),
    },
  };
};

describe("what a memory is", () => {
  it.effect("Call.rule's shared takes the place of Call.caching's", () =>
    Effect.gen(function* () {
      const fn = echo({ timeToLive: "Infinity" });
      const read = fn(1n).at(TOKEN);
      const [first, second] = [onChain(), onChain()];
      const apart = Call.caching({ shared: true, functions: [Call.rule(fn, { shared: false })] });
      yield* read.pipe(Effect.provide(apart), first.provide);
      yield* read.pipe(Effect.provide(apart), second.provide);
      assert.deepStrictEqual([ran(first), ran(second)], [1, 1]);
      const [third, fourth] = [onChain(), onChain()];
      const together = Call.caching({
        shared: false,
        functions: [Call.rule(fn, { shared: true })],
      });
      yield* read.pipe(Effect.provide(together), third.provide);
      yield* read.pipe(Effect.provide(together), fourth.provide);
      assert.deepStrictEqual([ran(third), ran(fourth)], [1, 0]);
    }),
  );

  it.effect(
    "a memory is the rules object's: a contract that declares an error shares it with the function",
    () =>
      Effect.gen(function* () {
        class Paused extends Err.make("Paused") {}
        const node = FakeNode.make();
        const fn = echo({ timeToLive: "Infinity" });
        const Guarded = Contract.make({ echo: fn, Paused });
        // the contract's copy is another function, with the same rules object
        assert.notStrictEqual(Guarded.echo, fn);
        yield* fn(1n).at(TOKEN).pipe(node.provide);
        yield* Guarded(TOKEN).echo(1n).pipe(node.provide);
        assert.strictEqual(ran(node), 1);
      }),
  );
});

describe("how old an answer is", () => {
  it.effect("counts from when the node was asked, in the memory and in a store", () =>
    Effect.gen(function* () {
      const slow = onChain({
        before: (method) => (method === "eth_call" ? Effect.sleep("25 seconds") : Effect.void),
      });
      const kept = recording();
      const layer = Call.caching({ store: Effect.succeed(kept.store) });
      const read = echo({ timeToLive: "1 minute" })(1n)
        .at(TOKEN)
        .pipe(Effect.provide(layer), slow.provide);
      const first = yield* Effect.forkChild(read);
      yield* TestClock.adjust("25 seconds");
      yield* Fiber.join(first);
      assert.deepStrictEqual([...kept.entries.values()], [`0:${FakeNode.word(1n)}`]);
      yield* TestClock.adjust("34 seconds");
      yield* read;
      assert.strictEqual(ran(slow), 1);
      yield* TestClock.adjust("1 second");
      const second = yield* Effect.forkChild(read);
      yield* TestClock.adjust("25 seconds");
      yield* Fiber.join(second);
      assert.strictEqual(ran(slow), 2);
    }),
  );
});

describe("the store", () => {
  const word = FakeNode.word;

  it.effect("is asked before the node, and written after it for the rule's time", () =>
    Effect.gen(function* () {
      const node = onChain();
      const kept = recording();
      const fn = echo({ timeToLive: "1 minute" });
      const layer = Call.caching({ store: Effect.succeed(kept.store) });
      const read = fn(1n).at(TOKEN);
      const key = `10:${yield* Call.cacheKey(read)}`;
      assert.strictEqual(yield* read.pipe(Effect.provide(layer), node.provide), 1n);
      assert.deepStrictEqual(kept.asked, [key]);
      assert.deepStrictEqual(kept.written, [[key, `0:${word(1n)}`, Duration.minutes(1)]]);
      // found there by a memory that does not have it: the node is not asked
      kept.entries.set(`10:${yield* Call.cacheKey(fn(2n).at(TOKEN))}`, `0:${word(7n)}`);
      assert.strictEqual(yield* fn(2n).at(TOKEN).pipe(Effect.provide(layer), node.provide), 7n);
      assert.strictEqual(ran(node), 1);
      // then kept in memory for the rule's time
      yield* fn(2n).at(TOKEN).pipe(Effect.provide(layer), node.provide);
      assert.lengthOf(kept.asked, 2);
    }),
  );

  it.effect("is not asked for a rule that cannot keep, nor for a hash read with no rule", () =>
    Effect.gen(function* () {
      const node = onChain();
      const kept = recording();
      const layer = Call.caching({ store: Effect.succeed(kept.store) });
      // no rule: past the cache
      yield* echo()(1n).at(TOKEN).pipe(Effect.provide(layer), node.provide);
      // a rule that keeps nothing
      yield* echo({ timeToLive: 0 })(1n).at(TOKEN).pipe(Effect.provide(layer), node.provide);
      // at a hash with no rule: kept in memory only
      yield* echo()(1n)
        .at(TOKEN)
        .pipe(
          Call.block({ blockHash: node.chain.at(3).hash }),
          Effect.provide(layer),
          node.provide,
        );
      assert.deepStrictEqual([kept.asked, kept.written], [[], []]);
      // a function rule can keep: asked, and written for what it gives
      const decided = echo({ timeToLive: (exit) => (Exit.isSuccess(exit) ? "1 hour" : 0) });
      yield* decided(1n).at(TOKEN).pipe(Effect.provide(layer), node.provide);
      assert.lengthOf(kept.asked, 1);
      assert.deepStrictEqual(kept.written[0]?.[2], Duration.hours(1));
    }),
  );

  it.effect("that dies in get is a miss, and in set is ignored; an interruption stays one", () =>
    Effect.gen(function* () {
      const node = onChain();
      const read = echo({ timeToLive: "Infinity" })(1n).at(TOKEN);
      const dying: Call.Store = {
        get: () => Effect.die("get died"),
        set: () => Effect.die("set died"),
      };
      const layer = Call.caching({ store: Effect.succeed(dying) });
      assert.strictEqual(yield* read.pipe(Effect.provide(layer), node.provide), 1n);
      const interrupted: Call.Store = { get: () => Effect.interrupt, set: () => Effect.void };
      const exit = yield* Effect.exit(
        echo({ timeToLive: "Infinity" })(1n)
          .at(TOKEN)
          .pipe(Effect.provide(Call.caching({ store: Effect.succeed(interrupted) })), node.provide),
      );
      assert.isTrue(Exit.isFailure(exit) && Cause.hasInterrupts(exit.cause));
    }),
  );

  it.effect("that throws when called is a store that fails: get a miss, set ignored", () =>
    Effect.gen(function* () {
      const node = onChain();
      const throwing: Call.Store = {
        get: () => {
          throw new Error("get threw");
        },
        set: () => {
          throw new Error("set threw");
        },
      };
      const layer = Call.caching({ store: Effect.succeed(throwing) });
      const read = echo({ timeToLive: "Infinity" })(1n).at(TOKEN);
      assert.strictEqual(yield* read.pipe(Effect.provide(layer), node.provide), 1n);
    }),
  );

  it.effect("is the one of the build the lookup runs in", () =>
    Effect.gen(function* () {
      const node = onChain();
      const stores: Array<ReturnType<typeof recording>> = [];
      // a store made at each build of the layer
      const layer = Call.caching({
        store: Effect.sync(() => {
          const made = recording();
          stores.push(made);
          return made.store;
        }),
      });
      const fn = echo({ timeToLive: "1 minute" });
      yield* fn(1n).at(TOKEN).pipe(Effect.provide(layer), node.provide);
      yield* fn(2n).at(TOKEN).pipe(Effect.provide(layer), node.provide);
      assert.lengthOf(stores, 2);
      assert.deepStrictEqual(
        stores.map(({ asked }) => asked.length),
        [1, 1],
      );
      // the memory is the layer's, shared by both builds
      yield* fn(1n).at(TOKEN).pipe(Effect.provide(layer), node.provide);
      assert.strictEqual(ran(node), 2);
    }),
  );

  it.effect("that fails to get is a miss, and that fails to set is ignored", () =>
    Effect.gen(function* () {
      const node = onChain();
      const read = echo({ timeToLive: "Infinity" })(1n).at(TOKEN);
      const failing = recording({ failsGet: true, failsSet: true });
      const layer = Call.caching({ store: Effect.succeed(failing.store) });
      assert.strictEqual(yield* read.pipe(Effect.provide(layer), node.provide), 1n);
      assert.lengthOf(failing.asked, 1);
      assert.lengthOf(failing.written, 1);
      // still kept in memory
      yield* read.pipe(Effect.provide(layer), node.provide);
      assert.strictEqual(ran(node), 1);
    }),
  );

  it.effect("can be the KeyValueStore of Effect, which the layer then needs", () =>
    Effect.gen(function* () {
      const node = onChain();
      const read = echo({ timeToLive: "Infinity" })(1n).at(TOKEN);
      const store = KeyValueStore.KeyValueStore;
      const fork = Effect.map(store, KeyValueStore.prefix("fork:"));
      yield* read.pipe(node.provide, Effect.provide(Call.caching({ store })));
      // after a restart: found there
      yield* read.pipe(node.provide, Effect.provide(Call.caching({ store })));
      assert.strictEqual(ran(node), 1);
      // under a prefix, apart
      yield* read.pipe(node.provide, Effect.provide(Call.caching({ store: fork })));
      assert.strictEqual(ran(node), 2);
      const key = `10:${yield* Call.cacheKey(read)}`;
      const kept = yield* store;
      assert.deepStrictEqual((yield* kept.keys).toSorted(), [key, `fork:${key}`].toSorted());
      assert.strictEqual(yield* kept.get(key), `0:${word(1n)}`);
    }).pipe(Effect.provide(KeyValueStore.layerMemory)),
  );

  it.effect("that hangs is waited for a second: get a miss, set ignored", () =>
    Effect.gen(function* () {
      const node = onChain();
      const hanging: Call.Store = { get: () => Effect.never, set: () => Effect.never };
      const layer = Call.caching({ store: Effect.succeed(hanging) });
      const reading = yield* echo({ timeToLive: "Infinity" })(1n)
        .at(TOKEN)
        .pipe(Effect.provide(layer), node.provide, Effect.forkChild);
      yield* TestClock.adjust("999 millis");
      assert.strictEqual(ran(node), 0);
      yield* TestClock.adjust("1 millis");
      assert.strictEqual(ran(node), 1);
      yield* TestClock.adjust("999 millis");
      assert.isUndefined(reading.pollUnsafe());
      yield* TestClock.adjust("1 millis");
      assert.strictEqual(yield* Fiber.join(reading), 1n);
    }),
  );

  it.effect("holding bytes that do not decode is a miss", () =>
    Effect.gen(function* () {
      const node = onChain();
      const kept = recording();
      const read = echo({ timeToLive: "Infinity" })(1n).at(TOKEN);
      kept.entries.set(`10:${yield* Call.cacheKey(read)}`, "0:0x01");
      const layer = Call.caching({ store: Effect.succeed(kept.store) });
      assert.strictEqual(yield* read.pipe(Effect.provide(layer), node.provide), 1n);
      assert.strictEqual(ran(node), 1);
    }),
  );

  it.effect("holding a value that does not say its time is a miss: its age is not known", () =>
    Effect.gen(function* () {
      const read = echo({ timeToLive: "Infinity" })(1n).at(TOKEN);
      const key = `10:${yield* Call.cacheKey(read)}`;
      const texts = ["now", "1.2.3", "1.0.0", ".", "-5", " 5", "1e3", "9".repeat(400)];
      const timed = texts.map((time) => `${time}:${word(7n)}`);
      for (const held of [word(7n), ...timed, "", null]) {
        const node = onChain();
        const store = { get: () => Effect.succeed(held), set: () => Effect.void };
        const layer = Call.caching({ store: Effect.succeed<Call.Store>(store) });
        const answer = yield* read.pipe(Effect.provide(layer), node.provide);
        assert.strictEqual(answer, 1n, `${key} held as ${held}`);
      }
    }),
  );

  it.effect("holding a value of a time to come is a miss: its age is not known either", () =>
    Effect.gen(function* () {
      const read = echo({ timeToLive: "1 minute" })(1n).at(TOKEN);
      const key = `10:${yield* Call.cacheKey(read)}`;
      // written by a server whose clock is a minute ahead, or by a page before its clock was set right
      for (const ahead of [1, 60_000, 365 * 86_400_000]) {
        const kept = recording();
        kept.entries.set(key, `${ahead}:${word(7n)}`);
        const layer = Call.caching({ store: Effect.succeed(kept.store) });
        assert.strictEqual(yield* read.pipe(Effect.provide(layer), onChain().provide), 1n);
        // and the next one finds a time that is right
        assert.strictEqual(kept.entries.get(key), `0:${word(1n)}`);
      }
    }),
  );

  it.effect("never makes an answer older than its rule, though it lets nothing expire", () =>
    Effect.gen(function* () {
      const kept = recording();
      const node = onChain();
      const fn = echo({ timeToLive: "1 minute" });
      const read = fn(1n).at(TOKEN);
      const server = () => {
        const layer = Call.caching({ store: Effect.succeed(kept.store) });
        return read.pipe(Effect.provide(layer), node.provide);
      };
      yield* server();
      // another server finds it 50 seconds later: 10 seconds are left
      yield* TestClock.adjust("50 seconds");
      const other = server();
      const [sent] = yield* Call.recorded(other);
      assert.deepStrictEqual(
        Object.values(sent).map(({ until }) => until),
        [60_000],
      );
      yield* TestClock.adjust("9 seconds");
      yield* other;
      assert.strictEqual(ran(node), 1);
      yield* TestClock.adjust("1 second");
      yield* other;
      assert.strictEqual(ran(node), 2);
      // a server started a day later asks
      yield* TestClock.adjust("1 day");
      yield* server();
      assert.strictEqual(ran(node), 3);
    }),
  );

  it.effect("gives a read nothing older than its own rule, whichever rule wrote it", () =>
    Effect.gen(function* () {
      const kept = recording();
      const node = onChain();
      const layer = Call.caching({ store: Effect.succeed(kept.store) });
      const trade = echo({ timeToLive: "1 minute" });
      const chart = Fn.rules(trade, { cache: { timeToLive: "1 hour" } });
      const at = (fn: typeof trade) => fn(1n).at(TOKEN).pipe(Effect.provide(layer), node.provide);
      yield* at(chart);
      yield* TestClock.adjust("30 minutes");
      yield* at(trade);
      assert.strictEqual(ran(node), 2);
    }),
  );

  it.effect("is not asked by a fresh read, and is written by it", () =>
    Effect.gen(function* () {
      const node = onChain();
      const kept = recording();
      const read = echo({ timeToLive: "Infinity" })(1n).at(TOKEN);
      const layer = Call.caching({ store: Effect.succeed(kept.store) });
      yield* read.pipe(Call.fresh, Effect.provide(layer), node.provide);
      assert.lengthOf(kept.asked, 0);
      assert.lengthOf(kept.written, 1);
    }),
  );

  it.effect("is left alone by an unshared memory and by Call.rule(fn, { store: false })", () =>
    Effect.gen(function* () {
      const fn = echo({ timeToLive: "Infinity" });
      const read = fn(1n).at(TOKEN);
      const kept = recording();
      const store = Effect.succeed(kept.store);
      yield* read.pipe(Effect.provide(Call.caching({ store, shared: false })), onChain().provide);
      yield* read.pipe(Effect.provide(Call.caching({ store })), FakeNode.make().provide);
      const off = Call.caching({ store, functions: [Call.rule(fn, { store: false })] });
      yield* read.pipe(Effect.provide(off), onChain().provide);
      assert.deepStrictEqual([kept.asked, kept.written], [[], []]);
    }),
  );

  it.effect("stands alone in front of the node under capacity 0", () =>
    Effect.gen(function* () {
      const node = onChain();
      const kept = recording();
      const read = echo({ timeToLive: "Infinity" })(1n).at(TOKEN);
      const layer = Call.caching({ capacity: 0, store: Effect.succeed(kept.store) });
      yield* twice(read).pipe(Effect.provide(layer), node.provide);
      assert.strictEqual(ran(node), 1);
      assert.lengthOf(kept.asked, 2);
    }),
  );

  it.effect("made by an effect: the layer needs what it needs", () =>
    Effect.gen(function* () {
      class Backend extends Context.Service<Backend, Call.Store>()("test/Backend") {}
      const node = onChain();
      const kept = recording();
      const layer = Call.caching({
        store: Effect.gen(function* () {
          return yield* Backend;
        }),
      }).pipe(Layer.provide(Layer.succeed(Backend)(kept.store)));
      yield* echo({ timeToLive: "Infinity" })(1n)
        .at(TOKEN)
        .pipe(Effect.provide(layer), node.provide);
      assert.lengthOf(kept.written, 1);
    }),
  );
});

describe("Call.cacheOf", () => {
  it.effect("is the memory reads use: set, invalidate, size", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      const fn = echo({ timeToLive: "Infinity" });
      const read = fn(1n).at(TOKEN);
      const cache = yield* Call.cacheOf(fn).pipe(node.provide);
      yield* Cache.set(cache, yield* Call.cacheKey(read), 42n);
      assert.strictEqual(yield* read.pipe(node.provide), 42n);
      assert.strictEqual(ran(node), 0);
      assert.strictEqual(yield* Cache.size(cache), 1);
      yield* Cache.invalidate(cache, yield* Call.cacheKey(read));
      assert.strictEqual(yield* read.pipe(node.provide), 1n);
      assert.strictEqual(ran(node), 1);
    }),
  );

  it.effect("reads a key it does not have, through the reader in context", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      const fn = echo({ timeToLive: "Infinity" });
      const cache = yield* Call.cacheOf(fn).pipe(node.provide);
      const key = yield* Call.cacheKey(fn(5n).at(TOKEN));
      assert.strictEqual(yield* Cache.get(cache, key).pipe(node.provide), 5n);
      assert.strictEqual(yield* fn(5n).at(TOKEN).pipe(node.provide), 5n);
      assert.strictEqual(ran(node), 1);
      // a key with a block is read at it
      const decided = echo({ timeToLive: () => "Infinity" });
      const at = yield* Call.cacheOf(decided).pipe(node.provide);
      const hash = node.chain.at(3).hash;
      const keyed = yield* Call.cacheKey(decided(6n).at(TOKEN), { block: { blockHash: hash } });
      assert.strictEqual(yield* Cache.get(at, keyed).pipe(node.provide), 6n);
      assert.deepStrictEqual(
        callsOf(node).map(({ block }) => block),
        ["latest", { blockHash: hash }],
      );
    }),
  );

  it.effect("reads a key as the read it is of: its sender, and a hash that must be canonical", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      const fn = echo({ timeToLive: () => "Infinity" });
      const from = "0x00000000000000000000000000000000000000f0" as Address.Address;
      const block = { blockHash: node.chain.at(3).hash, requireCanonical: true } as const;
      yield* Effect.gen(function* () {
        const cache = yield* Call.cacheOf(fn);
        for (const options of [{ from }, { block }])
          yield* Cache.get(cache, yield* Call.cacheKey(fn(5n).at(TOKEN), options));
      }).pipe(node.provide);
      const [sent, canonical] = node.requests
        .filter(({ method }) => method === "eth_call")
        .map(({ params }) => params);
      assert.strictEqual((sent![0] as { from: string }).from, Address.checksum(from));
      assert.isUndefined((canonical![0] as { from?: string }).from);
      assert.deepStrictEqual(canonical![1], block);
    }),
  );

  it.effect("reads a key it does not have in the store first", () =>
    Effect.gen(function* () {
      const node = onChain();
      const fn = echo({ timeToLive: "Infinity" });
      const key = yield* Call.cacheKey(fn(5n).at(TOKEN));
      const store = { get: () => Effect.succeed(`0:${FakeNode.word(6)}`), set: () => Effect.void };
      const read = Effect.flatMap(Call.cacheOf(fn), (cache) => Cache.get(cache, key));
      const stored = Call.caching({ store: Effect.succeed(store) });
      assert.strictEqual(yield* read.pipe(Effect.provide(stored), node.provide), 6n);
      assert.strictEqual(ran(node), 0);
    }),
  );

  it.effect("under a rule that keeps nothing, keeps nothing set", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      const fn = echo();
      const read = fn(1n).at(TOKEN);
      const cache = yield* Call.cacheOf(fn).pipe(node.provide);
      yield* Cache.set(cache, yield* Call.cacheKey(read), 42n);
      assert.strictEqual(yield* read.pipe(node.provide), 1n);
    }),
  );

  it.effect("is the one of the transport's chain", () =>
    Effect.gen(function* () {
      const [first, second] = [onChain(), onChain()];
      const fn = echo({ timeToLive: "Infinity" });
      const read = fn(1n).at(TOKEN);
      const shared = Call.caching({});
      const cache = yield* Call.cacheOf(fn).pipe(Effect.provide(shared), first.provide);
      yield* Cache.set(cache, yield* Call.cacheKey(read), 42n);
      assert.strictEqual(yield* read.pipe(Effect.provide(shared), second.provide), 42n);
      assert.strictEqual(ran(second), 0);
    }),
  );

  it("says what a get needs, in its type", () => {
    const fn = echo({ timeToLive: "Infinity" });
    const program = Effect.flatMap(Call.cacheOf(fn), (cache) => Cache.get(cache, "key"));
    type Needs = Effect.Services<typeof program>;
    const needs: Needs = undefined as unknown as Transport.Transport | Call.Reader;
    assert.isUndefined(needs);
  });
});

describe("the rules a function is given", () => {
  const forever = () => echo({ timeToLive: "Infinity" });
  /** The eth_calls two reads of `read` send, one after the other. */
  const sent = (read: Effect.Effect<bigint, unknown, Transport.Transport | Call.Reader>) =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      yield* twice(read).pipe(node.provide);
      return ran(node);
    });

  it.effect("merge cache field by field: a capacity alone keeps the time to live", () =>
    Effect.gen(function* () {
      const fn = forever();
      const roomy = Fn.rules(fn, { cache: { capacity: 5 } });
      assert.strictEqual(yield* sent(roomy(1n).at(TOKEN)), 1);
      const Token = Contract.rules(Contract.make({ echo: fn }), {
        echo: { cache: { capacity: 5 } },
      });
      assert.strictEqual(yield* sent(Token(TOKEN).echo(1n)), 1);
      // and what keeps nothing says so
      const none = Fn.rules(fn, { cache: { timeToLive: 0 } });
      assert.strictEqual(yield* sent(none(1n).at(TOKEN)), 2);
    }),
  );

  it.effect("given as undefined, a field or cache is not set: the definition's holds", () =>
    Effect.gen(function* () {
      const fn = forever();
      const Made = Contract.make({ echo: fn });
      const reads = [
        Fn.rules(fn, { cache: { timeToLive: undefined } })(1n).at(TOKEN),
        Fn.rules(fn, { cache: undefined })(1n).at(TOKEN),
        Contract.rules(Made, { echo: { cache: { timeToLive: undefined } } })(TOKEN).echo(1n),
        Contract.rules(Made, { echo: { cache: undefined } })(TOKEN).echo(1n),
      ];
      for (const read of reads) assert.strictEqual(yield* sent(read), 1);
      // as for Call.rule
      const ruled = Call.caching({ functions: [Call.rule(fn, { timeToLive: undefined })] });
      assert.strictEqual(yield* sent(fn(1n).at(TOKEN).pipe(Effect.provide(ruled))), 1);
    }),
  );
});

describe("the registry", () => {
  it.effect("holds each memory weakly: by its rules object, for a chain and for a transport", () =>
    Effect.gen(function* () {
      const node = onChain();
      const fn = echo({ timeToLive: "Infinity" });
      const { registry } = yield* Caching;
      yield* fn(1n).at(TOKEN).pipe(node.provide);
      assert.instanceOf(registry.byTransport, WeakMap);
      assert.instanceOf(registry.byTransport.get(node.transport), WeakMap);
      assert.instanceOf(registry.byChain.get(10), WeakMap);
      assert.isTrue(registry.byChain.get(10)!.has(fn[TypeId].rules));
    }).pipe(Effect.provide(Call.caching({}))),
  );
});
