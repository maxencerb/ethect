/**
 * The gas limit a transaction goes out with, from the gas a node measured.
 *
 * ```text
 * eth_estimateGas(call)           the estimate, and the margin: a fifth more
 *   21,000                        21,000: a plain transfer to an account that exists runs no code
 * eth_simulateV1(calls)           what each call used, a fourth more for the refund it may have
 *                                 had, and the margin on that: half as much again in all. A plain
 *                                 transfer too: Arbitrum leaves out what it pays for Ethereum
 *                                 On the Glamsterdam fork, `room` runs them again with these
 *   above 2^24, or the block's    that bound
 *   measured above 2^24           the chain has no such rule: the block alone bounds it
 *   since Glamsterdam             the block alone too: 2^24 bounds what a transaction runs, and
 *                                 the state it adds comes on top (EIP-8037)
 * ```
 *
 * A node measures on the state of the last block. The block that mines the transaction has
 * another one, and a later time: a vault pays its interest out, a pool crosses one more tick.
 */
import { Context, Effect } from "effect";
import type * as Block from "../../rpc/shapes/chain/Block.ts";
import type * as Simulate from "../../rpc/shapes/execution/Simulate.ts";

// Its type is declared in the file of its module, `Tx`, which gives the value under that name.
export const GasMargin: Context.Reference<number> = Context.Reference<number>(
  "@ethect/core/Tx/GasMargin",
  { defaultValue: () => 0.2 },
);

/** The gas of a plain transfer to an account that exists and has no code. */
const TRANSFER = 21_000n;

/**
 * The most gas one transaction may ask for on Ethereum, from Osaka (EIP-7825) to Glamsterdam. From
 * then on, the most it may run with.
 */
export const TRANSACTION = 2n ** 24n;

/** What bounds the gas of a transaction in a block. Only one since Glamsterdam has the hash. */
export type BlockGas = Pick<Block.Header, "gasLimit"> &
  Partial<Pick<Block.Header, "blockAccessListHash" | "number">>;

/** A margin is counted in parts of ten thousand. */
const WHOLE = 10_000n;

/** The highest margin there is, a thousand times what was measured: `Infinity` is that. */
const HIGHEST = 1000;

/**
 * The margin in those parts. What is no share of anything, a negative number or `NaN`, adds
 * nothing.
 */
const parts = (margin: number): bigint =>
  margin > 0 ? BigInt(Math.round(Math.min(margin, HIGHEST) * Number(WHOLE))) : 0n;

/**
 * The most a transaction may ask for in a block. One that was measured above 2^24 is on a chain
 * that does not have that rule: the block alone bounds it, as it does since Glamsterdam.
 */
export const highest = (block: BlockGas | undefined, measured = 0n): bigint | undefined => {
  // a node that says 0 says nothing
  const limit = block?.gasLimit || undefined;
  if (measured > TRANSACTION) return limit;
  if (limit === undefined) return TRANSACTION;
  return block?.blockAccessListHash != null || limit < TRANSACTION ? limit : TRANSACTION;
};

/**
 * The limit for a gas of which `needed / per` has to be there, which `measured` was found with.
 * What does not fit in a block goes as it was measured, and the node answers.
 */
const limitOf = (
  needed: bigint,
  per: bigint,
  measured: bigint,
  margin: number,
  block: BlockGas | undefined,
): bigint => {
  const raised = (needed * (WHOLE + parts(margin))) / (per * WHOLE);
  const bound = highest(block, measured);
  if (bound === undefined || raised <= bound) return raised;
  return measured > bound ? measured : bound;
};

/**
 * The limit for what a call used, which is less than what had to be there. A refund gives back up
 * to a fifth of it once the call is over (EIP-3529): a fourth more. And a call hands on 63/64 of
 * what it has: a 63rd more than the most it held at once, which not every node says.
 */
export const ofUsed = (
  { gasUsed, maxUsedGas }: Pick<Simulate.Call, "gasUsed" | "maxUsedGas">,
  margin: number,
  block: BlockGas | undefined,
): bigint => {
  // 5/4 of the one and 64/63 of the other, as parts of 252
  const [used, held] = [gasUsed * 315n, (maxUsedGas ?? 0n) * 256n];
  return limitOf(used > held ? used : held, 252n, gasUsed, margin, block);
};

/** The limit for one that was found to be enough: that, and the margin. */
export const raised = (limit: bigint, margin: number, block: BlockGas | undefined): bigint =>
  limitOf(limit, 1n, limit, margin, block);

/**
 * The limit for what `eth_estimateGas` said, with the margin in context. `block` gives what
 * bounds it, and is asked where there is a margin to add.
 */
export const added = <E, R>(
  estimate: bigint,
  block: Effect.Effect<BlockGas | undefined, E, R>,
): Effect.Effect<bigint, E, R> =>
  Effect.flatMap(GasMargin, (margin) =>
    estimate === TRANSFER || !(margin > 0)
      ? Effect.succeed(estimate)
      : Effect.map(block, (block) => raised(estimate, margin, block)),
  );
