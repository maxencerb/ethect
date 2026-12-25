import { assert, describe, it } from "@effect/vitest";
import { Cache, Deferred, Effect, Fiber, MutableHashMap, Option } from "effect";

// `Call.hydrate` brings the end of an entry Cache made down to the `until` it was sent with, in
// an observer of the lookup's fiber: it runs after Cache's own, which gives the entry its end.
// That is the order of Effect 4.2.2, not a promise of `Fiber.addObserver`. These tests say it
// as Effect does: one that goes red after an upgrade of Effect is the cause of the others in
// `hydrate.test.ts` and `across.test.ts`.
describe("what Call.hydrate relies on in Effect", () => {
  it.effect("a fiber calls its observers in the order they were added", () =>
    Effect.gen(function* () {
      const seen: Array<number> = [];
      const latch = yield* Deferred.make<void>();
      const fiber = yield* Effect.forkChild(Deferred.await(latch));
      for (const each of [1, 2, 3]) fiber.addObserver(() => void seen.push(each));
      yield* Deferred.succeed(latch, undefined);
      yield* Fiber.await(fiber);
      // every observer has run, whichever ran first
      yield* Effect.yieldNow;
      assert.deepStrictEqual(seen, [1, 2, 3]);
    }),
  );

  it.effect(
    "Cache gives an entry its end in an observer of the lookup's fiber, added before the lookup runs",
    () =>
      Effect.gen(function* () {
        const ends: Array<number | undefined> = [];
        const cache: Cache.Cache<string, string> = yield* Cache.makeWith(
          (key: string) =>
            Effect.withFiber((fiber) => {
              // what an observer added by the lookup sees: the end Cache gave the entry
              fiber.addObserver(() => {
                const entry = Option.getOrUndefined(MutableHashMap.get(cache.map, key));
                ends.push(entry?.expiresAt);
              });
              return Effect.succeed(key);
            }),
          { capacity: 10, timeToLive: () => "1 minute" },
        );
        assert.strictEqual(yield* Cache.get(cache, "a"), "a");
        // the test clock is at 0
        assert.deepStrictEqual(ends, [60_000]);
      }),
  );
});
