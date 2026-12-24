import { assert, describe, it } from "@effect/vitest";
import { Deferred, Effect, Exit, Fiber, References } from "effect";
import { asked, type Place, together } from "../../src/internal/together.ts";

// One question for all who ask at once, whoever of them gives up.

/** A place for one answer, and how many times the question was asked. */
const one = () => {
  let kept: Effect.Effect<number, string> | undefined;
  const place: Place<number, string> = {
    get: () => kept,
    set: (answer) => {
      kept = answer;
    },
  };
  const state = { times: 0 };
  /** Answers how many times it was asked, once the gate is open. */
  const question = (gate: Deferred.Deferred<void>) =>
    Effect.suspend(() => {
      state.times++;
      return Effect.as(Deferred.await(gate), state.times);
    });
  return { place, state, question };
};

describe("together", () => {
  it.effect("those who ask at once share an answer, and a kept one is given later", () =>
    Effect.gen(function* () {
      const { place, state, question } = one();
      const gate = yield* Deferred.make<void>();
      const ask = together(place, question(gate), Exit.isSuccess);
      const all = yield* Effect.forkChild(Effect.all([ask, ask], { concurrency: "unbounded" }));
      yield* Effect.yieldNow;
      yield* Deferred.succeed(gate, undefined);
      assert.deepStrictEqual(yield* Fiber.join(all), [1, 1]);
      assert.strictEqual(yield* ask, 1);
      assert.strictEqual(state.times, 1);
    }),
  );

  it.effect("an answer that is not kept is asked for again", () =>
    Effect.gen(function* () {
      const { place, state } = one();
      const fails = together(
        place,
        Effect.suspend(() => Effect.fail(`no ${++state.times}`)),
        Exit.isSuccess,
      );
      assert.strictEqual(yield* Effect.flip(fails), "no 1");
      assert.strictEqual(yield* Effect.flip(fails), "no 2");
      assert.isUndefined(place.get());
    }),
  );

  it.effect("whoever asked first gives up: those who wait for the answer get it", () =>
    Effect.gen(function* () {
      const { place, state, question } = one();
      const gate = yield* Deferred.make<void>();
      const ask = together(place, question(gate), Exit.isSuccess);
      const first = yield* Effect.forkChild(ask);
      yield* Effect.yieldNow;
      const second = yield* Effect.forkChild(ask);
      yield* Effect.yieldNow;
      yield* Fiber.interrupt(first);
      yield* Deferred.succeed(gate, undefined);
      assert.strictEqual(yield* Fiber.join(second), 1);
      assert.strictEqual(state.times, 1);
    }),
  );

  it.effect("the question has started when it is noted: what is sent next leaves after it", () =>
    Effect.gen(function* () {
      const { place, state, question } = one();
      yield* asked(place, question(yield* Deferred.make<void>()), Exit.isSuccess);
      assert.strictEqual(state.times, 1);
    }),
  );

  it.effect("a place that was cleared and given to another question is left to it", () =>
    Effect.gen(function* () {
      const { place, question } = one();
      const [first, second] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()];
      const before = yield* asked(place, question(first), () => false);
      place.set(undefined);
      const after = yield* asked(place, question(second), () => true);
      yield* Deferred.succeed(first, undefined);
      assert.strictEqual(yield* before, 1);
      yield* Deferred.succeed(second, undefined);
      assert.strictEqual(yield* after, 2);
      assert.strictEqual(yield* place.get()!, 2);
    }),
  );

  // The scheduler stops the first one after every step, and it is interrupted at each of them.
  it.effect("whoever asked first may be interrupted at any step: the others get an answer", () =>
    Effect.gen(function* () {
      for (let steps = 0; steps < 30; steps++) {
        const { place, question } = one();
        const gate = yield* Deferred.make<void>();
        const first = yield* Effect.forkChild(
          together(place, question(gate), Exit.isSuccess).pipe(
            Effect.provideService(References.MaxOpsBeforeYield, 0),
          ),
        );
        for (let step = 0; step < steps; step++) yield* Effect.yieldNow;
        yield* Fiber.interrupt(first);
        const next = yield* Effect.forkChild(together(place, question(gate), Exit.isSuccess));
        yield* Deferred.succeed(gate, undefined);
        for (let step = 0; step < 200; step++) yield* Effect.yieldNow;
        assert.isDefined(next.pollUnsafe(), `interrupted after ${steps} steps`);
      }
    }),
  );
});
