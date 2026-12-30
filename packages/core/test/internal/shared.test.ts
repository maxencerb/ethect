import { assert, describe, it } from "@effect/vitest";
import { Deferred, Effect, Exit, Fiber, References } from "effect";
import { TestClock } from "effect/testing";
import { LATE, shared } from "../../src/internal/shared.ts";
import { Retries } from "../../src/transport/retries.ts";

// One question for all who ask at once, whoever of them gives up.

/** A question that answers how many times it was asked, once the gate it is asked at is open. */
const one = (keeps: (exit: Exit.Exit<number, string>) => boolean = Exit.isSuccess) => {
  const gates: Array<Deferred.Deferred<void>> = [];
  const question = shared(
    Effect.suspend((): Effect.Effect<number, string> => {
      const gate = Deferred.makeUnsafe<void>();
      const times = gates.push(gate);
      return Effect.as(Deferred.await(gate), times);
    }),
    keeps,
  );
  return { ...question, gates, open: (at: number) => Deferred.succeed(gates[at - 1]!, undefined) };
};

describe("shared", () => {
  it.effect("those who ask at once share an answer, and a kept one is given later", () =>
    Effect.gen(function* () {
      const { answer, gates, open } = one();
      const all = yield* Effect.forkChild(
        Effect.all([answer, answer], { concurrency: "unbounded" }),
      );
      yield* Effect.yieldNow;
      yield* open(1);
      assert.deepStrictEqual(yield* Fiber.join(all), [1, 1]);
      // it is kept for good, long after a question on its way would be late
      yield* TestClock.adjust(LATE * 100);
      assert.strictEqual(yield* answer, 1);
      assert.lengthOf(gates, 1);
    }),
  );

  it.effect("an answer that is not kept is asked for again", () =>
    Effect.gen(function* () {
      let times = 0;
      const { answer } = shared(
        Effect.suspend(() => Effect.fail(`no ${++times}`)),
        Exit.isSuccess,
      );
      assert.strictEqual(yield* Effect.flip(answer), "no 1");
      assert.strictEqual(yield* Effect.flip(answer), "no 2");
    }),
  );

  it.effect("it is asked again though the date of the machine is set back", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(1_000_000);
      const { asked, gates, open } = one(() => false);
      const first = yield* asked;
      yield* open(1);
      assert.strictEqual(yield* first, 1);
      yield* TestClock.setTime(0);
      yield* asked;
      assert.lengthOf(gates, 2);
    }),
  );

  it.effect("whoever asked first gives up: those who wait for the answer get it", () =>
    Effect.gen(function* () {
      const { answer, gates, open } = one();
      const first = yield* Effect.forkChild(answer);
      yield* Effect.yieldNow;
      const second = yield* Effect.forkChild(answer);
      yield* Effect.yieldNow;
      yield* Fiber.interrupt(first);
      yield* open(1);
      assert.strictEqual(yield* Fiber.join(second), 1);
      assert.lengthOf(gates, 1);
    }),
  );

  it.effect("all give up: the question goes on, and the next one finds its answer", () =>
    Effect.gen(function* () {
      const { answer, gates, open } = one();
      yield* Fiber.interrupt(yield* Effect.forkChild(answer, { startImmediately: true }));
      yield* open(1);
      yield* Effect.yieldNow;
      assert.strictEqual(yield* answer, 1);
      assert.lengthOf(gates, 1);
    }),
  );

  it.effect("the question has left when it is asked: what is sent next leaves after it", () =>
    Effect.gen(function* () {
      const { asked, gates } = one();
      yield* asked;
      assert.lengthOf(gates, 1);
    }),
  );

  it.effect("nobody joins one that is late: it is left alone, and its answer is not kept", () =>
    Effect.gen(function* () {
      const { answer, asked, gates, left, open } = one();
      const before = yield* asked;
      assert.strictEqual(left(0), LATE);
      yield* TestClock.adjust(LATE - 1);
      yield* asked;
      assert.lengthOf(gates, 1);
      assert.strictEqual(left(LATE - 1), 1);
      yield* TestClock.adjust(1);
      assert.isUndefined(left(LATE));
      const after = yield* asked;
      assert.lengthOf(gates, 2);
      yield* open(1);
      assert.strictEqual(yield* before, 1);
      // the end of the first one says nothing of the second
      assert.strictEqual(left(LATE), LATE);
      yield* open(2);
      assert.strictEqual(yield* after, 2);
      assert.strictEqual(yield* answer, 2);
    }),
  );

  it.effect("it is nobody's own: it has the default tries, whatever the first one was given", () =>
    Effect.gen(function* () {
      const { answer } = shared(Retries.use(Effect.succeed), Exit.isSuccess);
      const once = { while: () => false };
      assert.deepStrictEqual(yield* Effect.provideService(answer, Retries, once), {});
    }),
  );

  // The scheduler stops the first one after every step, and it is interrupted at each of them.
  it.effect("whoever asked first may be interrupted at any step: the others get an answer", () =>
    Effect.gen(function* () {
      for (let steps = 0; steps < 40; steps++) {
        const gate = yield* Deferred.make<void>();
        const { answer } = shared(Deferred.await(gate), Exit.isSuccess);
        const first = yield* Effect.forkChild(
          Effect.provideService(answer, References.MaxOpsBeforeYield, 0),
        );
        for (let step = 0; step < steps; step++) yield* Effect.yieldNow;
        yield* Fiber.interrupt(first);
        const next = yield* Effect.forkChild(answer);
        yield* Deferred.succeed(gate, undefined);
        for (let step = 0; step < 200; step++) yield* Effect.yieldNow;
        assert.isDefined(next.pollUnsafe(), `interrupted after ${steps} steps`);
      }
    }),
  );
});
