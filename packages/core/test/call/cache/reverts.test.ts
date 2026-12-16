import { assert, describe, it } from "@effect/vitest";
import { Cache, Effect, Exit, Layer } from "effect";
import { Abi, Call, Contract, Err, Fn, type Hex, Revert, Transport } from "../../../src/index.ts";
import * as FakeNode from "../fakeNode.ts";
import { TOKEN } from "../reads.ts";

class Paused extends Err.make("Paused", {}) {}

/** A function that returns its argument, under the rule given: a definition of its own each time. */
const echo = (cache: Fn.Cache<bigint, Fn.Failure<never>>) =>
  Fn.view<[value: bigint]>()("echo", { inputs: [Abi.uint256], output: Abi.uint256, cache });

/**
 * A reader of the program's own whose every call reverts with `Paused`, after a yield: a read
 * issued beside it joins it. It counts its calls.
 */
const pausing = () => {
  const counted = { calls: 0 };
  const how: Call.How = {
    call: () =>
      Effect.andThen(Effect.yieldNow, () => {
        counted.calls++;
        return Effect.fail(
          new Revert.Unknown({ selector: Paused.selector, data: Paused.selector }),
        );
      }),
  };
  const transport = Transport.Transport.of({ request: (method) => Effect.die(method) });
  const layer = Layer.merge(Call.reader(how), Layer.succeed(Transport.Transport)(transport));
  return { counted, layer };
};

/** The tag of what a read failed with. */
const tagOf = (exit: Exit.Exit<unknown, unknown>) =>
  Exit.isFailure(exit)
    ? (exit.cause.reasons.find((reason) => reason._tag === "Fail") as { error: { _tag: string } })
        .error._tag
    : "success";

describe("a revert is decoded by each read with its own function (decision 25)", () => {
  it.effect(
    "joined: the contract's read gets its error, the bare function's a revert it can name",
    () =>
      Effect.gen(function* () {
        const fn = echo({ timeToLive: 0 });
        const Guarded = Contract.make({ echo: fn, Paused });
        for (const order of ["contract first", "bare first"] as const) {
          const { counted, layer } = pausing();
          const guarded = Effect.exit(Guarded(TOKEN).echo(7n));
          const bare = Effect.exit(fn(7n).at(TOKEN));
          const [byContract, byBare] =
            order === "contract first"
              ? yield* Effect.all([guarded, bare], { concurrency: "unbounded" }).pipe(
                  Effect.provide(layer),
                )
              : yield* Effect.all([bare, guarded], { concurrency: "unbounded" }).pipe(
                  Effect.map(([b, g]) => [g, b] as const),
                  Effect.provide(layer),
                );
          assert.strictEqual(counted.calls, 1, order);
          assert.strictEqual(tagOf(byContract), "Paused", order);
          assert.strictEqual(tagOf(byBare), "RevertUnknown", order);
        }
      }),
  );

  it.effect(
    "kept: each read decodes the revert again, and the rule is given it as the read that asked decoded it",
    () =>
      Effect.gen(function* () {
        const seen: Array<string> = [];
        const fn = echo({
          timeToLive: (exit) => {
            seen.push(tagOf(exit));
            return Exit.isFailure(exit) ? "Infinity" : 0;
          },
        });
        const Guarded = Contract.make({ echo: fn, Paused });
        const { counted, layer } = pausing();
        const byContract = yield* Effect.exit(Guarded(TOKEN).echo(7n)).pipe(Effect.provide(layer));
        const byBare = yield* Effect.exit(fn(7n).at(TOKEN)).pipe(Effect.provide(layer));
        const again = yield* Effect.exit(Guarded(TOKEN).echo(7n)).pipe(Effect.provide(layer));
        assert.strictEqual(counted.calls, 1);
        assert.deepStrictEqual(
          [tagOf(byContract), tagOf(byBare), tagOf(again)],
          ["Paused", "RevertUnknown", "Paused"],
        );
        // the contract's read asked the node: the rule saw its error
        assert.deepStrictEqual(seen, ["Paused"]);
      }),
  );

  it.effect("in a Call.all too", () =>
    Effect.gen(function* () {
      const fn = echo({ timeToLive: 0 });
      const Guarded = Contract.make({ echo: fn, Paused });
      const { layer } = pausing();
      const [byBare, byContract] = yield* Call.all([fn(7n).at(TOKEN), Guarded(TOKEN).echo(7n)], {
        mode: "result",
      }).pipe(Effect.provide(layer));
      assert.strictEqual((byBare as { failure: { _tag: string } }).failure._tag, "RevertUnknown");
      assert.strictEqual((byContract as { failure: { _tag: string } }).failure._tag, "Paused");
    }),
  );
});

describe("a lookup", () => {
  it.effect(
    "serves only its own read: inside another lookup, a key of Call.cacheOf is read from the key",
    () =>
      Effect.gen(function* () {
        const node = FakeNode.make();
        const outer = echo({ timeToLive: "Infinity" });
        const inner = echo({ timeToLive: "Infinity" });
        const cache = yield* Call.cacheOf(inner).pipe(node.provide);
        const key = yield* Call.keyOf(inner(5n).at(TOKEN));
        let found: unknown;
        // a reader of the program's own that reads the other memory while it answers
        const how: Call.How = {
          call: (request) =>
            Effect.map(Cache.get(cache, key).pipe(node.provide, Effect.orDie), (value) => {
              found = value;
              return `0x${request.data.slice(-64)}` as Hex.Hex;
            }),
        };
        const layer = Layer.merge(
          Call.reader(how),
          Layer.succeed(Transport.Transport)(node.transport),
        );
        assert.strictEqual(yield* outer(1n).at(TOKEN).pipe(Effect.provide(layer)), 1n);
        assert.strictEqual(found, 5n);
      }),
  );
});
