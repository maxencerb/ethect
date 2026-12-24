import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { Tx } from "../../../src/index.ts";
import { added, ofUsed } from "../../../src/signer/local/gasMargin.ts";

const CAP = 2n ** 24n;
const BLOCK = 60_000_000n;

describe("the gas limit of a transaction", () => {
  it.effect(
    "is the estimate and a fifth more, within what a transaction and a block may have",
    () =>
      Effect.gen(function* () {
        const limits: ReadonlyArray<readonly [estimate: bigint, limit: bigint, block?: bigint]> = [
          // a plain transfer runs no code: it costs that in any block
          [21_000n, 21_000n],
          // rounded down
          [21_001n, 25_201n],
          [46_146n, 55_375n],
          [100_000n, 120_000n],
          // the most of a transaction, then of a block below it
          [15_000_000n, CAP],
          [CAP, CAP],
          [100_000n, 110_000n, 110_000n],
          [100_000n, 100_000n, 100_000n],
          // above a bound already: what the node says is what is sent
          [20_000_000n, 20_000_000n],
          [100_000n, 100_000n, 90_000n],
          // a node that says 0 of its blocks says nothing
          [100_000n, 120_000n, 0n],
        ];
        for (const [estimate, limit, block = BLOCK] of limits) {
          assert.strictEqual(yield* added(estimate, Effect.succeed(block)), limit);
        }
        assert.strictEqual(yield* added(100_000n, Effect.succeed(undefined)), 120_000n);
      }),
  );

  it.effect("follows Tx.GasMargin, and asks for no block when there is nothing to add", () =>
    Effect.gen(function* () {
      const withMargin = (margin: number, estimate = 100_000n) =>
        added(estimate, Effect.succeed(BLOCK)).pipe(Effect.provideService(Tx.GasMargin, margin));
      assert.strictEqual(yield* withMargin(0.5), 150_000n);
      assert.strictEqual(yield* withMargin(0.0125), 101_250n);
      assert.strictEqual(yield* withMargin(1), 200_000n);
      assert.strictEqual(yield* withMargin(Infinity), CAP);

      const unasked = Effect.die("a block was asked for");
      for (const margin of [0, -1, Number.NaN]) {
        const limit = added(100_000n, unasked).pipe(Effect.provideService(Tx.GasMargin, margin));
        assert.strictEqual(yield* limit, 100_000n);
      }
      assert.strictEqual(yield* added(21_000n, unasked), 21_000n);
    }),
  );

  it("of what a call used: a fourth more for its refund, then the margin", () => {
    // half as much again in all: the margin is not on top of it
    assert.strictEqual(ofUsed(100_000n, 0.2, BLOCK), 150_000n);
    assert.strictEqual(ofUsed(21_001n, 0.2, BLOCK), 31_501n);
    assert.strictEqual(ofUsed(100_000n, 0, BLOCK), 125_000n);
    assert.strictEqual(ofUsed(21_000n, 0.2, BLOCK), 21_000n);
    assert.strictEqual(ofUsed(14_000_000n, 0.2, BLOCK), CAP);
    assert.strictEqual(ofUsed(100_000n, 0.2, 130_000n), 130_000n);
    // no chain with that bound mined it: the refund still has to be there
    assert.strictEqual(ofUsed(20_000_000n, 0.2, 2n ** 50n), 25_000_000n);
  });
});
