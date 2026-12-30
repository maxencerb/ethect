import { assert, describe, it } from "@effect/vitest";
import { Cache, Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { Abi, type Address, Call, Fn, type Transport } from "../../../src/index.ts";
import { register } from "../../../src/internal/chain.ts";
import { chain, multicall3 } from "../../harness/chains.ts";
import { callsOf } from "../aggregates.ts";
import * as FakeNode from "../fakeNode.ts";
import { TOKEN } from "../reads.ts";

const me = "0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed" as Address.Address;

/** A balance kept for an hour, of a function of its own each time. */
const balanceOf = (cache: Fn.Cache<bigint, Fn.Failure<never>> = { timeToLive: "1 hour" }) =>
  Fn.view<[id: bigint]>()("balance", { inputs: [Abi.uint256], outputs: Abi.uint256, cache });

/** A transport for chain 10, which answers what `state` said when it was asked, after `wait`. */
const nodeOf = (state: { value: bigint }, wait: Effect.Effect<void> = Effect.void) => {
  let said = 0n;
  const node = FakeNode.make({
    contract: () => FakeNode.word(said),
    before: () =>
      Effect.suspend(() => {
        const { value } = state;
        return Effect.andThen(
          wait,
          Effect.sync(() => {
            said = value;
          }),
        );
      }),
  });
  register(node.transport, chain(10, { contracts: multicall3(0n) }));
  return node;
};

/** A store in memory, with what `Call.forget` needs or without it. */
const storeOf = (canRemove = true) => {
  const entries = new Map<string, string>();
  const store: Call.Store = {
    get: (key) => Effect.sync(() => entries.get(key)),
    set: (key, value) => Effect.sync(() => void entries.set(key, value)),
    ...(canRemove && { remove: (key: string) => Effect.sync(() => void entries.delete(key)) }),
  };
  return { entries, store };
};

/** A program whose balance is 1 and will be 2, and how it runs over a transport. */
const program = (options: Call.Caching = {}) => {
  const state = { value: 1n };
  const caching = Call.caching(options);
  const over =
    (node: ReturnType<typeof nodeOf>) =>
    <A, E>(effect: Effect.Effect<A, E, Transport.Transport | Call.Reader>) =>
      effect.pipe(node.provide, Effect.provide(caching));
  const node = nodeOf(state);
  return { state, node, over, run: over(node) };
};

describe("Call.forget", () => {
  it.effect("the next read of that call asks the node, and no other", () =>
    Effect.gen(function* () {
      const { state, node, run } = program();
      const fn = balanceOf();
      const [mine, other] = [fn(1n).at(TOKEN), fn(2n).at(TOKEN)];
      yield* run(Effect.all([mine, other]));
      state.value = 2n;
      assert.strictEqual(yield* run(mine), 1n);
      yield* run(Call.forget(mine));
      assert.deepStrictEqual(yield* run(Effect.all([mine, other])), [2n, 1n]);
      assert.lengthOf(callsOf(node), 3);
    }),
  );

  it.effect("the answer of the block and the sender given, or piped around", () =>
    Effect.gen(function* () {
      const { state, run } = program();
      const mine = balanceOf()(1n).at(TOKEN);
      const reads = Effect.all([
        mine,
        mine.pipe(Call.block(5n)),
        mine.pipe(Call.from(me)),
        mine.pipe(Call.block("safe")),
      ]);
      yield* run(reads);
      state.value = 2n;
      yield* run(Call.forget(mine, { block: 5n }));
      assert.deepStrictEqual(yield* run(reads), [1n, 2n, 1n, 1n]);
      state.value = 3n;
      yield* run(Call.forget(mine).pipe(Call.from(me)));
      assert.deepStrictEqual(yield* run(reads), [1n, 2n, 3n, 1n]);
      yield* run(Call.forget(mine).pipe(Call.block("safe")));
      assert.deepStrictEqual(yield* run(reads), [1n, 2n, 3n, 3n]);
    }),
  );

  it.effect("one kept for good is forgotten at every block", () =>
    Effect.gen(function* () {
      const { state, run } = program();
      const mine = balanceOf({ timeToLive: "Infinity" })(1n).at(TOKEN);
      yield* run(mine);
      state.value = 2n;
      yield* run(Call.forget(mine, { block: 5n }));
      assert.strictEqual(yield* run(mine), 2n);
    }),
  );

  it.effect("in the store too, and what a store cannot delete is passed by", () =>
    Effect.gen(function* () {
      for (const canRemove of [true, false]) {
        const kept = storeOf(canRemove);
        const { state, run } = program({ store: Effect.succeed(kept.store) });
        const mine = balanceOf()(1n).at(TOKEN);
        yield* run(mine);
        state.value = 2n;
        yield* run(Call.forget(mine));
        assert.strictEqual(kept.entries.size, canRemove ? 0 : 1);
        assert.strictEqual(yield* run(mine), 2n);
        // the new answer took its place
        assert.deepStrictEqual(
          [...kept.entries.values()].map((value) => value.split(":")[1]),
          [FakeNode.word(2n)],
        );
      }
    }),
  );

  it.effect("what another program over the store asked before, and writes after", () =>
    Effect.gen(function* () {
      const kept = storeOf();
      const [here, there] = [
        program({ store: Effect.succeed(kept.store) }),
        program({ store: Effect.succeed(kept.store) }),
      ];
      const mine = balanceOf()(1n).at(TOKEN);
      // another tab, whose node takes a second
      const asked = yield* Effect.forkChild(
        there.over(nodeOf(there.state, Effect.sleep("1 second")))(mine),
      );
      yield* TestClock.adjust("500 millis");
      here.state.value = 2n;
      yield* here.run(Call.forget(mine));
      yield* TestClock.adjust("500 millis");
      assert.strictEqual(yield* Fiber.join(asked), 1n);
      assert.strictEqual(kept.entries.size, 1);
      assert.strictEqual(yield* here.run(mine), 2n);
    }),
  );

  it.effect("what a server read before, and sends after: at the next page", () =>
    Effect.gen(function* () {
      const [page, server] = [program(), program()];
      const mine = balanceOf()(1n).at(TOKEN);
      yield* server.run(mine);
      yield* TestClock.adjust("5 seconds");
      page.state.value = 2n;
      yield* page.run(Call.forget(mine));
      yield* TestClock.adjust("5 seconds");
      // the server answers from its memory
      const [older] = yield* server.run(Call.recorded(mine));
      yield* page.run(Call.hydrate(older));
      assert.strictEqual(yield* page.run(mine), 2n);
    }),
  );

  it.effect("what a server sent without a time, or from a clock ahead: nobody knows its age", () =>
    Effect.gen(function* () {
      for (const at of [undefined, 60_000]) {
        const { state, run } = program();
        const mine = balanceOf()(1n).at(TOKEN);
        const key = `10:${yield* Call.cacheKey(mine)}`;
        state.value = 2n;
        yield* run(Call.forget(mine));
        const answer = FakeNode.word(1n);
        yield* run(Call.hydrate({ [key]: at === undefined ? { answer } : { answer, at } }));
        assert.strictEqual(yield* run(mine), 2n);
      }
    }),
  );

  it.effect("and nothing that was read since: the server's new answer is taken", () =>
    Effect.gen(function* () {
      const [page, server] = [program(), program()];
      const mine = balanceOf()(1n).at(TOKEN);
      yield* page.run(Call.forget(mine));
      yield* TestClock.adjust("5 seconds");
      server.state.value = 2n;
      const [newer] = yield* server.run(Call.recorded(mine));
      yield* page.run(Call.hydrate(newer));
      assert.strictEqual(yield* page.run(mine), 2n);
      assert.lengthOf(callsOf(page.node), 0);
    }),
  );

  it.effect(
    "a store that hangs or fails is given a second, and the memory forgets all the same",
    () =>
      Effect.gen(function* () {
        for (const [remove, waits] of [
          [() => Effect.never, "1 second"],
          [() => Effect.fail("down"), 0],
          [() => Effect.die("died"), 0],
        ] as const) {
          const { state, run } = program({
            store: Effect.succeed({
              get: () => Effect.undefined,
              set: () => Effect.void,
              remove,
            }),
          });
          const mine = balanceOf()(1n).at(TOKEN);
          yield* run(mine);
          state.value = 2n;
          const forgetting = yield* Effect.forkChild(run(Call.forget(mine)));
          yield* TestClock.adjust(waits);
          yield* Fiber.join(forgetting);
          assert.strictEqual(yield* run(mine), 2n);
        }
      }),
  );

  it.effect("a read on its way gives its answer, which is kept nowhere", () =>
    Effect.gen(function* () {
      for (const how of [Call.fresh, <A, E, R>(read: Effect.Effect<A, E, R>) => read]) {
        const kept = storeOf();
        const { state, over } = program({ store: Effect.succeed(kept.store) });
        const slow = nodeOf(state, Effect.sleep("1 second"));
        const mine = balanceOf()(1n).at(TOKEN);
        const before = yield* Effect.forkChild(over(slow)(how(mine)));
        yield* TestClock.adjust("500 millis");
        state.value = 2n;
        yield* over(slow)(Call.forget(mine));
        // one that begins now joins nothing asked before
        const after = yield* Effect.forkChild(over(slow)(mine));
        yield* TestClock.adjust("500 millis");
        assert.strictEqual(yield* Fiber.join(before), 1n);
        assert.strictEqual(kept.entries.size, 0);
        yield* TestClock.adjust("500 millis");
        assert.strictEqual(yield* Fiber.join(after), 2n);
        assert.deepStrictEqual(
          [...kept.entries.values()].map((value) => value.split(":")[1]),
          [FakeNode.word(2n)],
        );
        state.value = 3n;
        assert.strictEqual(yield* over(slow)(mine), 2n);
      }
    }),
  );

  it.effect("a read of another call on its way is written to the store as ever", () =>
    Effect.gen(function* () {
      const kept = storeOf();
      const { state, over } = program({ store: Effect.succeed(kept.store) });
      const slow = nodeOf(state, Effect.sleep("1 second"));
      const fn = balanceOf();
      const other = yield* Effect.forkChild(over(slow)(fn(2n).at(TOKEN)));
      yield* TestClock.adjust("500 millis");
      yield* over(slow)(Call.forget(fn(1n).at(TOKEN)));
      yield* TestClock.adjust("500 millis");
      yield* Fiber.join(other);
      assert.strictEqual(kept.entries.size, 1);
    }),
  );

  it.effect(
    "a read made while the store deletes, and finds the old answer there, asks the node",
    () =>
      Effect.gen(function* () {
        const kept = storeOf();
        const store: Call.Store = {
          ...kept.store,
          remove: (key) => Effect.andThen(Effect.sleep("500 millis"), kept.store.remove!(key)),
        };
        const { state, run } = program({
          store: Effect.succeed(store),
          capacity: 1,
        });
        const fn = balanceOf();
        const mine = fn(1n).at(TOKEN);
        yield* run(mine);
        // the memory has room for this one alone
        yield* run(fn(2n).at(TOKEN));
        state.value = 2n;
        const forgetting = yield* Effect.forkChild(run(Call.forget(mine)));
        yield* TestClock.adjust("100 millis");
        assert.strictEqual(yield* run(mine), 2n);
        yield* TestClock.adjust("400 millis");
        yield* Fiber.join(forgetting);
        assert.strictEqual(yield* run(mine), 2n);
      }),
  );

  it.effect("a read asked aside, while another transport is asked, is joined no more either", () =>
    Effect.gen(function* () {
      const { state, over } = program();
      const mine = balanceOf()(1n).at(TOKEN);
      const [hung, slow, late] = [
        nodeOf(state, Effect.never),
        nodeOf(state, Effect.sleep("1 second")),
        nodeOf(state, Effect.sleep("10 seconds")),
      ];
      yield* Effect.forkChild(over(hung)(mine));
      yield* TestClock.adjust("1 millis");
      const before = yield* Effect.forkChild(over(slow)(mine));
      yield* TestClock.adjust("500 millis");
      state.value = 2n;
      yield* over(slow)(Call.forget(mine));
      // another transport is asked first again: this one asks aside
      yield* Effect.forkChild(over(late)(mine));
      yield* TestClock.adjust("1 millis");
      const after = yield* Effect.forkChild(over(slow)(mine));
      yield* TestClock.adjust("1 second");
      assert.deepStrictEqual([yield* Fiber.join(before), yield* Fiber.join(after)], [1n, 2n]);
      assert.strictEqual(yield* over(slow)(mine), 2n);
    }),
  );

  it.effect("what a server sent, and no read took yet", () =>
    Effect.gen(function* () {
      const { state, run } = program();
      const mine = balanceOf()(1n).at(TOKEN);
      const key = `10:${yield* Call.cacheKey(mine)}`;
      state.value = 2n;
      yield* run(Call.hydrate({ [key]: { answer: FakeNode.word(1n) } }));
      yield* run(Call.forget(mine));
      assert.strictEqual(yield* run(mine), 2n);
    }),
  );

  it.effect("nothing, of a function that keeps nothing: no memory is made, no store asked", () =>
    Effect.gen(function* () {
      const kept = storeOf();
      const removed: Array<string> = [];
      const store = {
        ...kept.store,
        remove: (key: string) => Effect.sync(() => void removed.push(key)),
      };
      const plain = Fn.view<[id: bigint]>()("balance", {
        inputs: [Abi.uint256],
        outputs: Abi.uint256,
      });
      const off = balanceOf();
      const { run } = program({
        store: Effect.succeed(store),
        functions: [Call.rule(off, false)],
      });
      yield* run(Call.forget(plain(1n).at(TOKEN)));
      yield* run(Call.forget(off(1n).at(TOKEN)));
      assert.lengthOf(removed, 0);
      // kept out of the store by its rule: the memory alone
      const apart = balanceOf();
      const alone = program({
        store: Effect.succeed(store),
        functions: [Call.rule(apart, { store: false })],
      });
      const mine = apart(1n).at(TOKEN);
      yield* alone.run(mine);
      yield* alone.run(Call.forget(mine));
      assert.strictEqual(yield* alone.run(Effect.flatMap(Call.cacheOf(apart), Cache.size)), 0);
      assert.lengthOf(removed, 0);
    }),
  );

  it.effect("fails as the call does, when its arguments do not encode", () =>
    Effect.gen(function* () {
      const { run } = program();
      const error = yield* Effect.flip(run(Call.forget(balanceOf()(-1n).at(TOKEN))));
      assert.strictEqual(error._tag, "AbiError");
    }),
  );
});
