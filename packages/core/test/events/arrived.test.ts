import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import * as Blocks from "../../src/events/blocks.ts";
import { Transport } from "../../src/index.ts";
import { dateSet, ways } from "../harness/dateSet.ts";

describe("a block that the node does not have yet", () => {
  for (const [to, skew] of ways) {
    it.effect(`is waited for a minute, and no more, when the date is set ${to}`, () =>
      Effect.gen(function* () {
        const date = yield* dateSet;
        const waiting = yield* Effect.forkChild(
          Blocks.arrived(7n).pipe(
            Effect.provideService(Transport.Transport, {
              request: () => Effect.succeed(null),
            }),
            date.provide,
          ),
        );
        yield* TestClock.adjust("10 seconds");
        yield* date.by(skew);
        yield* TestClock.adjust("49 seconds");
        assert.isUndefined(waiting.pollUnsafe());
        yield* TestClock.adjust("3 seconds");
        assert.isDefined(waiting.pollUnsafe());
        assert.isUndefined(yield* Fiber.join(waiting));
      }),
    );
  }
});
