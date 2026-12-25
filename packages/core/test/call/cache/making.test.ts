/**
 * A version of Effect whose `Cache.makeWith` does not end at once: the memory cannot be made.
 * Mocked here, `Cache.makeWith` yielding once before it gives its cache. The suite shares its
 * modules between files, so the library and Effect are loaded again, inside the test, after the
 * mock: everything the test runs is of that second load.
 */
import type { Exit } from "effect";
import { afterAll, assert, it, vi } from "vite-plus/test";

afterAll(() => {
  vi.doUnmock("effect");
  vi.resetModules();
});

it("a memory that cannot be made at once: the read, Call.all and Call.cacheOf die, none throws", async () => {
  vi.resetModules();
  vi.doMock("effect", async (importOriginal) => {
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
  const { Cause, Effect, Exit } = await import("effect");
  const { Abi, Call, Fn } = await import("../../../src/index.ts");
  const FakeNode = await import("../fakeNode.ts");
  const { TOKEN } = await import("../reads.ts");

  const echo = Fn.view<[value: bigint]>()("echo", {
    inputs: [Abi.uint256],
    outputs: Abi.uint256,
    cache: { timeToLive: "Infinity" },
  });
  /** Whether an exit is a defect that says the memory could not be made. */
  const unmade = (exit: Exit.Exit<unknown, unknown>) =>
    Exit.isFailure(exit) &&
    Cause.hasDies(exit.cause) &&
    String(Cause.squash(exit.cause)).includes("Cache.makeWith did not end at once");

  const node = FakeNode.make();
  const exits = await Effect.runPromise(
    Effect.all([
      Effect.exit(echo(1n).at(TOKEN)),
      Effect.exit(Call.all([echo(2n).at(TOKEN)])),
      Effect.exit(Call.cacheOf(echo)),
    ]).pipe(node.provide),
  );
  assert.deepStrictEqual(exits.map(unmade), [true, true, true]);
  assert.strictEqual(node.count("eth_call"), 0);
});
