/**
 * A version of Effect whose `Cache.makeWith` does not end at once: the memory cannot be made.
 * Mocked here, `Cache.makeWith` yielding once before it gives its cache.
 */
import { assert, it } from "@effect/vitest";
import { Cause, Effect, Exit } from "effect";
import { vi } from "vite-plus/test";
import { Abi, Call, Fn } from "../../../src/index.ts";
import * as FakeNode from "../fakeNode.ts";
import { TOKEN } from "../reads.ts";

vi.mock("effect", async (importOriginal) => {
  const original = await importOriginal<typeof import("effect")>();
  return {
    ...original,
    Cache: {
      ...original.Cache,
      makeWith: (...args: Parameters<typeof original.Cache.makeWith>) =>
        original.Effect.andThen(original.Effect.yieldNow, original.Cache.makeWith(...args)),
    },
  };
});

const echo = Fn.view<[value: bigint]>()("echo", {
  inputs: [Abi.uint256],
  output: Abi.uint256,
  cache: { timeToLive: "Infinity" },
});

/** Whether an exit is a defect that says the memory could not be made. */
const unmade = (exit: Exit.Exit<unknown, unknown>) =>
  Exit.isFailure(exit) &&
  Cause.hasDies(exit.cause) &&
  String(Cause.squash(exit.cause)).includes("Cache.makeWith did not end at once");

it.effect(
  "a memory that cannot be made at once: the read, Call.all and Call.cacheOf die, none throws",
  () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      assert.isTrue(unmade(yield* Effect.exit(echo(1n).at(TOKEN)).pipe(node.provide)));
      assert.isTrue(unmade(yield* Effect.exit(Call.all([echo(2n).at(TOKEN)])).pipe(node.provide)));
      assert.isTrue(unmade(yield* Effect.exit(Call.cacheOf(echo)).pipe(node.provide)));
      assert.strictEqual(node.count("eth_call"), 0);
    }),
);
