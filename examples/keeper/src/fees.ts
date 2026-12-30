export interface FeePolicy {
  /** The most paid for one unit of gas, tip included, in wei. */
  readonly maxFeePerGas: bigint;
  /** What the block builder is given for one unit of gas, to start with, in wei. */
  readonly tip: bigint;
}

export type Fees = { readonly maxFeePerGas: bigint; readonly maxPriorityFeePerGas: bigint };

const min = (a: bigint, b: bigint) => (a < b ? a : b);

/** What to send with: room for the base fee to double. Nothing when gas costs more than we pay. */
export const feesFor = (baseFee: bigint, { maxFeePerGas, tip }: FeePolicy): Fees | undefined =>
  baseFee + tip > maxFeePerGas
    ? undefined
    : { maxFeePerGas: min(2n * baseFee + tip, maxFeePerGas), maxPriorityFeePerGas: tip };
