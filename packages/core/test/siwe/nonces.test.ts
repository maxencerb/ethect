import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { TestClock } from "effect/testing";
import { Siwe } from "../../src/siwe.ts";
import { keptIn } from "../../src/siwe/nonces.ts";

const take = (nonce: string) => Siwe.Nonces.use((nonces) => nonces.take(nonce));

/** A store in memory that a test can look into, and that can stop answering. */
const store = () => {
  const kept = new Map<string, string>();
  const state = { answers: true, gets: 0 };
  const answer = <A>(method: string, value: () => A) =>
    // a store answers later: whoever else asks at once has asked by then
    Effect.andThen(
      Effect.yieldNow,
      Effect.suspend(() =>
        state.answers
          ? Effect.sync(value)
          : Effect.fail(
              new KeyValueStore.KeyValueStoreError({ message: "The disk is full", method }),
            ),
      ),
    );
  const layer = Layer.succeed(KeyValueStore.KeyValueStore)(
    KeyValueStore.makeStringOnly({
      get: (key) => {
        state.gets += 1;
        return answer("get", () => kept.get(key));
      },
      set: (key, value) => answer("set", () => void kept.set(key, value)),
      remove: (key) => answer("remove", () => void kept.delete(key)),
      keys: answer("keys", () => [...kept.keys()]),
      clear: answer("clear", () => kept.clear()),
      size: answer("size", () => kept.size),
    }),
  );
  return { kept, state, layer };
};

const layers = [
  ["in memory", (options?: { readonly lifetime?: "1 minute" }) => Siwe.noncesInMemory(options)],
  [
    "in a KeyValueStore",
    (options?: { readonly lifetime?: "1 minute" }) =>
      Siwe.noncesInKeyValueStore(options).pipe(Layer.provide(store().layer)),
  ],
] as const;

describe.each(layers)("Siwe.Nonces %s", (_, layer) => {
  it.effect("gives a nonce of 32 characters that EIP-4361 allows, a new one each time", () =>
    Effect.gen(function* () {
      const nonces = yield* Effect.all(Array.from({ length: 100 }, () => Siwe.nonce));
      assert.strictEqual(new Set(nonces).size, 100);
      for (const nonce of nonces) assert.match(nonce, /^[0-9a-f]{32}$/);
    }).pipe(Effect.provide(layer())),
  );

  it.effect("takes a nonce once", () =>
    Effect.gen(function* () {
      const [first, second] = [yield* Siwe.nonce, yield* Siwe.nonce];
      assert.isTrue(yield* take(first));
      assert.isFalse(yield* take(first));
      assert.isTrue(yield* take(second));
      assert.isFalse(yield* take("never0given"));
    }).pipe(Effect.provide(layer())),
  );

  it.effect("takes it once when a hundred ask at the same time", () =>
    Effect.gen(function* () {
      const nonce = yield* Siwe.nonce;
      const taken = yield* Effect.all(
        Array.from({ length: 100 }, () => take(nonce)),
        { concurrency: "unbounded" },
      );
      assert.strictEqual(taken.filter(Boolean).length, 1);
      assert.isFalse(yield* take(nonce));
    }).pipe(Effect.provide(layer())),
  );

  it.effect("keeps it ten minutes, to the millisecond", () =>
    Effect.gen(function* () {
      const [early, late] = [yield* Siwe.nonce, yield* Siwe.nonce];
      yield* TestClock.adjust("599999 millis");
      assert.isTrue(yield* take(early));
      yield* TestClock.adjust("1 millis");
      assert.isFalse(yield* take(late));
    }).pipe(Effect.provide(layer())),
  );

  it.effect("keeps it for as long as it is told", () =>
    Effect.gen(function* () {
      const nonce = yield* Siwe.nonce;
      yield* TestClock.adjust("1 minute");
      assert.isFalse(yield* take(nonce));
    }).pipe(Effect.provide(layer({ lifetime: "1 minute" }))),
  );
});

describe("Siwe.noncesInMemory", () => {
  it.effect("forgets the nonces nobody used, as others are given", () => {
    const kept = new Map<string, number>();
    return Effect.gen(function* () {
      for (let given = 0; given < 20; given++) yield* Siwe.nonce;
      assert.strictEqual(kept.size, 20);
      yield* TestClock.adjust("30 seconds");
      const later = yield* Siwe.nonce;
      yield* TestClock.adjust("30 seconds");
      const last = yield* Siwe.nonce;
      assert.deepStrictEqual([...kept.keys()], [later, last]);
    }).pipe(Effect.provideService(Siwe.Nonces, keptIn(kept, 60_000)));
  });
});

describe("Siwe.noncesInKeyValueStore", () => {
  it.effect("takes a nonce once from one store, through a layer built for each request", () => {
    const { layer } = store();
    return Effect.gen(function* () {
      const shared = yield* KeyValueStore.KeyValueStore;
      const request = <A, E>(effect: Effect.Effect<A, E, Siwe.Nonces>) =>
        Effect.provide(
          effect,
          Siwe.noncesInKeyValueStore().pipe(
            Layer.provide(Layer.succeed(KeyValueStore.KeyValueStore)(shared)),
          ),
          { local: true },
        );
      const nonce = yield* request(Siwe.nonce);
      const taken = yield* Effect.all(
        Array.from({ length: 10 }, () => request(take(nonce))),
        { concurrency: "unbounded" },
      );
      assert.strictEqual(taken.filter(Boolean).length, 1);
    }).pipe(Effect.provide(layer));
  });

  it.effect("shares a store with others, and removes the nonces nobody used", () => {
    const { kept, layer } = store();
    return Effect.gen(function* () {
      kept.set("session:alice", "hers");
      const unused = yield* Siwe.nonce;
      assert.deepStrictEqual([...kept.keys()], ["session:alice", `siwe-nonce:${unused}`]);
      yield* TestClock.adjust("10 minutes");
      const fresh = yield* Siwe.nonce;
      assert.deepStrictEqual([...kept.keys()], ["session:alice", `siwe-nonce:${fresh}`]);
    }).pipe(Effect.provide(Siwe.noncesInKeyValueStore().pipe(Layer.provide(layer))));
  });

  it.effect("looks for those once per lifetime, and not for each nonce", () => {
    const { state, layer } = store();
    return Effect.gen(function* () {
      for (let given = 0; given < 20; given++) yield* Siwe.nonce;
      assert.strictEqual(state.gets, 1);
      yield* TestClock.adjust("9 minutes");
      yield* Siwe.nonce;
      assert.strictEqual(state.gets, 1);
    }).pipe(Effect.provide(Siwe.noncesInKeyValueStore().pipe(Layer.provide(layer))));
  });

  it.effect("is read again by a server that starts over the same store", () => {
    const { layer } = store();
    const server = Effect.provide(Siwe.noncesInKeyValueStore().pipe(Layer.provide(layer)), {
      local: true,
    });
    return Effect.gen(function* () {
      const nonce = yield* server(Siwe.nonce);
      assert.isTrue(yield* server(take(nonce)));
      assert.isFalse(yield* server(take(nonce)));
    });
  });

  it.effect(
    "fails as SiweNoncesError when the store does not answer, and the nonce is still there",
    () => {
      const { state, layer } = store();
      return Effect.gen(function* () {
        const nonce = yield* Siwe.nonce;
        state.answers = false;
        for (const failing of [Siwe.nonce, take(nonce)]) {
          const error = yield* Effect.flip<unknown, Siwe.NoncesError, Siwe.Nonces>(failing);
          assert.strictEqual(error._tag, "SiweNoncesError");
          assert.strictEqual(
            error.message,
            "The store of the nonces did not answer: The disk is full",
          );
        }
        state.answers = true;
        assert.isTrue(yield* take(nonce));
      }).pipe(Effect.provide(Siwe.noncesInKeyValueStore().pipe(Layer.provide(layer))));
    },
  );
});
