import { assert, it } from "@effect/vitest";
import { Effect, Option } from "effect";
import { hurry } from "./hurry.ts";

it.live("a machine that stalls does not end a time limit before what it waits for", () =>
  Effect.gen(function* () {
    // for a quarter of a second nothing of the test runs: longer than the limit is on a quick clock
    const stall = setTimeout(() => {
      const end = performance.now() + 250;
      while (performance.now() < end);
    }, 20);
    yield* Effect.addFinalizer(() => Effect.sync(() => clearTimeout(stall)));
    // a pause, then an answer that takes a turn of the event loop, as the one of a node
    const answered = Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 1)));
    const asked = Effect.andThen(Effect.sleep("1 second"), answered);
    const found = yield* hurry(Effect.timeoutOption(asked, "2 seconds"));
    assert.isTrue(Option.isSome(found));
  }).pipe(Effect.scoped),
);
