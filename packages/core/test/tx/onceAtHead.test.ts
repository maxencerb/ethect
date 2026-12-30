import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import type { Block } from "../../src/index.ts";
import { Transport } from "../../src/index.ts";
import { once } from "../../src/tx/wait/shared.ts";

const head = { hash: `0x${"11".repeat(32)}` } as Block.Head;
const transport = { request: () => Effect.never };

describe("what several waits ask at a head", () => {
  it.effect("is asked again when it is late, once, however long the second answer takes", () =>
    Effect.gen(function* () {
      let times = 0;
      // the first was cut with the request it was of. The second is slow, and answers
      const ask = Effect.suspend(() =>
        ++times === 1 ? Effect.never : Effect.as(Effect.sleep("20 seconds"), times),
      );
      const asking = once(head, "name", ask);
      yield* Fiber.interrupt(yield* Effect.forkChild(asking, { startImmediately: true }));
      yield* TestClock.adjust("1 second");
      const waits = yield* Effect.forkChild(asking, { startImmediately: true });
      yield* TestClock.adjust("26 seconds");
      assert.strictEqual(yield* Fiber.join(waits), 2);
      assert.strictEqual(times, 2);
      assert.strictEqual(yield* asking, 2);
    }).pipe(Effect.provideService(Transport.Transport, transport)),
  );
});
