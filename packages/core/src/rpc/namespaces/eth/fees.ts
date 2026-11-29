/** `eth_` methods about the fee market. */
import { Schema } from "effect";
import * as BlockId from "../../shapes/BlockId.ts";
import * as FeeHistory from "../../shapes/chain/FeeHistory.ts";
import type { _ } from "../../../internal/names.ts";
import * as Method from "../../Method.ts";
import * as Quantity from "../../../primitives/Quantity.ts";

/** The node's suggestion for a legacy gas price, in wei. */
export const gasPrice = Method.make()("eth_gasPrice", [], Quantity.schema);

/** The node's suggestion for a priority fee, in wei. */
export const maxPriorityFeePerGas = Method.make()("eth_maxPriorityFeePerGas", [], Quantity.schema);

/** The base fee of the next block, in wei. */
export const baseFee = Method.make()("eth_baseFee", [], Quantity.schema);

/** The blob base fee of the next block, in wei; `null` on a chain without blobs, as Arbitrum answers. */
export const blobBaseFee = Method.make()("eth_blobBaseFee", [], Schema.NullOr(Quantity.schema));

/**
 * Base fees and gas usage over `blockCount` blocks ending at `newestBlock`,
 * with the priority fees paid at the given percentiles of each block's gas.
 */
export const feeHistory = Method.make<[blockCount: _, newestBlock: _, rewardPercentiles: _]>()(
  "eth_feeHistory",
  [Quantity.numberSchema, BlockId.numberOrTagSchema, Schema.Array(Schema.Number)],
  FeeHistory.schema,
);
