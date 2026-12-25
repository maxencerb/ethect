/**
 * GasPriceOracle, what an OP Stack chain charges beside the gas of a transaction. It is at one
 * address on every chain of the stack, so `GasPriceOracle` is the contract at that address:
 * `GasPriceOracle.getL1Fee(transaction)` is a read, which merges with the others of a program.
 */
import { uint32, uint256 } from "../abi/types/integers.ts";
import { bytes } from "../abi/types/hex.ts";
import * as Contract from "../contract/Contract.ts";
import * as Fn from "../contract/Fn.ts";
import type { _ } from "../internal/names.ts";
import { GAS_PRICE_ORACLE } from "./predeploys.ts";

/**
 * What the chain charges to publish a transaction on the L1, in wei: given the bytes of the
 * transaction before it is signed. The oracle counts the signature itself.
 */
export const getL1Fee = Fn.view<[transaction: _]>()("getL1Fee", {
  inputs: [bytes],
  outputs: uint256,
});

/** The most `getL1Fee` can be for a transaction of this many bytes, not signed. */
export const getL1FeeUpperBound = Fn.view<[unsignedSize: _]>()("getL1FeeUpperBound", {
  inputs: [uint256],
  outputs: uint256,
});

/** What the operator of the chain charges for this much gas, in wei. */
export const getOperatorFee = Fn.view<[gasUsed: _]>()("getOperatorFee", {
  inputs: [uint256],
  outputs: uint256,
});

/** The base fee of the L1, as the chain last heard of it. */
export const l1BaseFee = Fn.view("l1BaseFee", { outputs: uint256 });

/** The blob base fee of the L1, as the chain last heard of it. */
export const blobBaseFee = Fn.view("blobBaseFee", { outputs: uint256 });

/** The weight of the L1 base fee in the L1 fee. */
export const baseFeeScalar = Fn.view("baseFeeScalar", { outputs: uint32 });

/** The weight of the L1 blob base fee in the L1 fee. */
export const blobBaseFeeScalar = Fn.view("blobBaseFeeScalar", { outputs: uint32 });

// Under a name, for its sentences to reach the built declaration.
const definitions = {
  /**
   * What the chain charges to publish a transaction on the L1, in wei: given the bytes of the
   * transaction before it is signed. The oracle counts the signature itself.
   */
  getL1Fee,
  /** The most `getL1Fee` can be for a transaction of this many bytes, not signed. */
  getL1FeeUpperBound,
  /** What the operator of the chain charges for this much gas, in wei. */
  getOperatorFee,
  /** The base fee of the L1, as the chain last heard of it. */
  l1BaseFee,
  /** The blob base fee of the L1, as the chain last heard of it. */
  blobBaseFee,
  /** The weight of the L1 base fee in the L1 fee. */
  baseFeeScalar,
  /** The weight of the L1 blob base fee in the L1 fee. */
  blobBaseFeeScalar,
} as const;

/** The oracle, at its address: `GasPriceOracle.getOperatorFee(21_000n)`. */
export const GasPriceOracle: Contract.Bound<typeof definitions> =
  Contract.make(definitions)(GAS_PRICE_ORACLE);
