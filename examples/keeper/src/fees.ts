import type { Tx } from "@ethect/core";

export interface FeePolicy {
  /** The most paid for one unit of gas, tip included, in wei. */
  readonly maxFeePerGas: bigint;
  /** What the block builder is given for one unit of gas, to start with, in wei. */
  readonly tip: bigint;
}

type Fees = { readonly maxFeePerGas: bigint; readonly maxPriorityFeePerGas: bigint };

const min = (a: bigint, b: bigint) => (a < b ? a : b);

/** What to send with: room for the base fee to double. Nothing when gas costs more than we pay. */
export const feesFor = (baseFee: bigint, { maxFeePerGas, tip }: FeePolicy): Fees | undefined =>
  baseFee + tip > maxFeePerGas
    ? undefined
    : { maxFeePerGas: min(2n * baseFee + tip, maxFeePerGas), maxPriorityFeePerGas: tip };

/** A quarter more: a node takes a replacement when both fees are an eighth higher at least. */
const raised = (fee: bigint) => (fee * 5n) / 4n + 1n;

/** What takes the place of a transaction that is stuck. Nothing when that is more than we pay. */
export const raise = (sent: Tx.Fields, { maxFeePerGas }: FeePolicy): Fees | undefined => {
  const next = {
    maxFeePerGas: raised(sent.maxFeePerGas ?? 0n),
    maxPriorityFeePerGas: raised(sent.maxPriorityFeePerGas ?? 0n),
  };
  return next.maxFeePerGas > maxFeePerGas ? undefined : next;
};
