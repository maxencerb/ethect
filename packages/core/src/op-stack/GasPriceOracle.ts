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
  output: uint256,
});

/** The most `getL1Fee` can be for a transaction of this many bytes, not signed. */
export const getL1FeeUpperBound = Fn.view<[unsignedSize: _]>()("getL1FeeUpperBound", {
  inputs: [uint256],
  output: uint256,
});

/** What the operator of the chain charges for this much gas, in wei. */
export const getOperatorFee = Fn.view<[gasUsed: _]>()("getOperatorFee", {
  inputs: [uint256],
  output: uint256,
});

/** The base fee of the L1, as the chain last heard of it. */
export const l1BaseFee = Fn.view()("l1BaseFee", { inputs: [], output: uint256 });

/** The blob base fee of the L1, as the chain last heard of it. */
export const blobBaseFee = Fn.view()("blobBaseFee", { inputs: [], output: uint256 });

/** The weight of the L1 base fee in the L1 fee. */
export const baseFeeScalar = Fn.view()("baseFeeScalar", { inputs: [], output: uint32 });

/** The weight of the L1 blob base fee in the L1 fee. */
export const blobBaseFeeScalar = Fn.view()("blobBaseFeeScalar", { inputs: [], output: uint32 });

/** The oracle, at its address: `GasPriceOracle.getOperatorFee(21_000n)`. */
export const GasPriceOracle = Contract.make({
  getL1Fee,
  getL1FeeUpperBound,
  getOperatorFee,
  l1BaseFee,
  blobBaseFee,
  baseFeeScalar,
  blobBaseFeeScalar,
})(GAS_PRICE_ORACLE);
