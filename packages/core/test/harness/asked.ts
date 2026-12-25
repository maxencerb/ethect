/**
 * Whether the node of a test is asked something. It is a real process that takes its own time: a clock
 * of `hurry.ts`, which goes quicker than the real one, waits for its answers.
 */
import { Context, Effect, Layer } from "effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

/** How many ms in a row nobody asks anything, for the node to be done: the next request follows. */
const STILL = 3;

/** A turn of the event loop, on no clock of a test. */
const tick = Effect.callback<void>((resume) => {
  const timer = setTimeout(() => resume(Effect.void), 1);
  return Effect.sync(() => clearTimeout(timer));
});

const make = () => {
  let asking = 0;
  let asked = 0;
  /** When the last answer came, and for how many ms nobody asked anything before that. */
  let since = performance.now();
  let before = 0;
  const still = () => before + (asking === 0 ? performance.now() - since : 0);
  return {
    /** `fetch`, whose requests are counted until their answer is there, with its body. */
    fetch: (async (input, init) => {
      before = still();
      asking += 1;
      asked += 1;
      try {
        const answer = await fetch(input, init);
        return answer.body === null ? answer : new Response(await answer.arrayBuffer(), answer);
      } finally {
        asking -= 1;
        since = performance.now();
      }
    }) as typeof fetch,
    /** For how many ms nobody asked the node anything, all in all. */
    still,
    /** Until nobody asks the node anything. */
    quiet: Effect.gen(function* () {
      for (let turns = 0, last = asked; turns < STILL; last = asked) {
        yield* tick;
        turns = asking === 0 && asked === last ? turns + 1 : 0;
      }
    }),
  };
};

export type Asked = ReturnType<typeof make>;

/** What is asked of the node of a test, by its programs and by its bundler. */
export const Asked = Context.Reference<Asked>("test/Asked", { defaultValue: make });

/** Counts what a layer asks over HTTP, and gives the count to the test beside it. */
export const counted = <A, E, R>(http: Layer.Layer<A, E, R>) =>
  Layer.unwrap(
    Effect.sync(() => {
      const asked = make();
      return Layer.merge(
        Layer.provide(http, Layer.succeed(FetchHttpClient.Fetch)(asked.fetch)),
        Layer.succeed(Asked)(asked),
      );
    }),
  );
