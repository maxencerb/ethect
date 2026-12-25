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
          // measured above 2^24: the chain has no such rule, and its block is the bound
          [CAP + 1n, 20_132_660n],
          [18_000_000n, 21_600_000n],
          [55_000_000n, BLOCK],
          // it does not fit in a block: what the node says is what is sent
          [100_000n, 100_000n, 90_000n],
          [20_000_000n, 20_000_000n, 19_000_000n],
          // a node that says 0 of its blocks says nothing
          [100_000n, 120_000n, 0n],
        ];
        for (const [estimate, limit, block = BLOCK] of limits) {
          assert.strictEqual(yield* added(estimate, Effect.succeed({ gasLimit: block })), limit);
        }
        assert.strictEqual(yield* added(100_000n, Effect.succeed(undefined)), 120_000n);
      }),
  );

  it.effect(
    "is bounded by the block alone since Glamsterdam, which a field of the block says",
    () =>
      Effect.gen(function* () {
        const since = { gasLimit: BLOCK, blockAccessListHash: `0x${"ab".repeat(32)}` } as const;
        assert.strictEqual(yield* added(15_000_000n, Effect.succeed(since)), 18_000_000n);
        assert.strictEqual(yield* added(CAP, Effect.succeed(since)), 20_132_659n);
        assert.strictEqual(yield* added(55_000_000n, Effect.succeed(since)), BLOCK);
        assert.strictEqual(ofUsed({ gasUsed: 14_000_000n }, 0.2, since), 21_000_000n);
        // a node that says nothing of its gas
        assert.strictEqual(yield* added(CAP, Effect.succeed({ ...since, gasLimit: 0n })), CAP);
      }),
  );

  it.effect("follows Tx.GasMargin, and asks for no block when there is nothing to add", () =>
    Effect.gen(function* () {
      const withMargin = (margin: number, estimate = 100_000n) =>
        added(estimate, Effect.succeed({ gasLimit: BLOCK })).pipe(
          Effect.provideService(Tx.GasMargin, margin),
        );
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
    const of = (gasUsed: bigint, margin: number, block: bigint | undefined = BLOCK) =>
      ofUsed({ gasUsed }, margin, block === undefined ? undefined : { gasLimit: block });
    // half as much again in all: the margin is not on top of it
    assert.strictEqual(of(100_000n, 0.2), 150_000n);
    assert.strictEqual(of(21_001n, 0.2), 31_501n);
    assert.strictEqual(of(100_000n, 0), 125_000n);
    // a plain transfer too: Arbitrum says 21,000 of one that needs more
    assert.strictEqual(of(21_000n, 0.2), 31_500n);
    assert.strictEqual(of(14_000_000n, 0.2), CAP);
    assert.strictEqual(of(14_000_000n, 0.2, undefined), CAP);
    assert.strictEqual(of(CAP, 0.2), CAP);
    assert.strictEqual(of(100_000n, 0.2, 130_000n), 130_000n);
    // above 2^24 the chain has no such rule, and its block is the bound
    assert.strictEqual(of(20_000_000n, 0.2), 30_000_000n);
    assert.strictEqual(of(20_000_000n, 0.2, undefined), 30_000_000n);
    assert.strictEqual(of(25_000_000n, 0.2, 30_000_000n), 30_000_000n);
    assert.strictEqual(of(100_000n, 0.2, 100_000n), 100_000n);
    // it does not fit in a block
    assert.strictEqual(of(31_000_000n, 0.2, 30_000_000n), 31_000_000n);
  });

  it("of the most a call held, when a refund hides less than what its calls must be given", () => {
    // twenty lines cleared behind a proxy: `eth_estimateGas` says 125,312
    const call = { gasUsed: 99_006n, maxUsedGas: 123_757n };
    assert.strictEqual(ofUsed(call, 0, { gasLimit: BLOCK }), 125_721n);
    assert.strictEqual(ofUsed(call, 0.2, { gasLimit: BLOCK }), 150_865n);
    // the refund is the larger
    assert.strictEqual(
      ofUsed({ gasUsed: 100_000n, maxUsedGas: 100_000n }, 0, { gasLimit: BLOCK }),
      125_000n,
    );
  });
});
