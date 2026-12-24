/**
 * The gas limit a transaction goes out with, from the gas a node measured.
 *
 * ```text
 * a plain transfer, 21,000        21,000: it runs no code, and costs that in any block
 * eth_estimateGas(call)           the estimate, and the margin: a fifth more
 * eth_simulateV1(calls)           what each call used, a fourth more for the refund it may have
 *                                 had, and the margin on that: half as much again in all
 *   above 2^24, or the block's    that bound
 *   the gas itself is above it    no margin: the chain has no such bound, or the node says so
 * ```
 *
 * A node measures on the state of the last block. The block that mines the transaction has
 * another one, and a later time: a vault pays its interest out, a pool crosses one more tick.
 */
import { Context, Effect } from "effect";

// Its type is declared in the file of its module, `Tx`, which gives the value under that name.
export const GasMargin: Context.Reference<number> = Context.Reference<number>(
  "@ethect/core/Tx/GasMargin",
  { defaultValue: () => 0.2 },
);

/** The gas of a transfer to an account without code: what an empty transaction costs. */
export const TRANSFER = 21_000n;

/** The most gas one transaction may ask for on Ethereum, since Osaka (EIP-7825). */
const TRANSACTION = 2n ** 24n;

/** A margin is counted in parts of ten thousand. */
const WHOLE = 10_000n;

/** The margin in those parts. What is no share of anything, a negative number or `NaN`, adds nothing. */
const parts = (margin: number): bigint =>
  margin > 0 ? BigInt(Math.round(Math.min(margin, 1000) * Number(WHOLE))) : 0n;

/** The limit for a gas of which `quarters` fourths have to be there, in a block of `block` gas. */
const limitOf =
  (quarters: bigint) =>
  (gas: bigint, margin: number, block: bigint | undefined): bigint => {
    if (gas === TRANSFER) return gas;
    // a node that says 0 says nothing
    const bound = block && block < TRANSACTION ? block : TRANSACTION;
    if (gas > bound) return (gas * quarters) / 4n;
    const raised = (gas * quarters * (WHOLE + parts(margin))) / (4n * WHOLE);
    return raised < bound ? raised : bound;
  };

/** The limit for what `eth_estimateGas` said: the least the call goes through with. */
const ofEstimate = limitOf(4n);

/**
 * The limit for what a call used, which is less than what had to be there: a refund gives back
 * up to a fifth of it (EIP-3529), once the call is over.
 */
export const ofUsed = limitOf(5n);

/**
 * The limit for what `eth_estimateGas` said, with the margin in context. `block` gives the gas
 * limit of a block, and is asked where there is a margin to add.
 */
export const added = <E, R>(
  estimate: bigint,
  block: Effect.Effect<bigint | undefined, E, R>,
): Effect.Effect<bigint, E, R> =>
  Effect.flatMap(GasMargin, (margin) =>
    estimate === TRANSFER || !(margin > 0)
      ? Effect.succeed(estimate)
      : Effect.map(block, (block) => ofEstimate(estimate, margin, block)),
  );
