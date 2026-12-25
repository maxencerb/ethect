/** What `eth_feeHistory` returns. */
import { Schema } from "effect";
import { emptyIfAbsent, nullish } from "../../../internal/schema.ts";
import * as Quantity from "../../../primitives/Quantity.ts";

const fields = {
  oldestBlock: Quantity.schema,
  // Asked about no block, geth sends `null` for these and anvil leaves the first out.
  baseFeePerGas: emptyIfAbsent(Quantity.schema),
  gasUsedRatio: emptyIfAbsent(Schema.Number),
  reward: nullish(Schema.Array(Schema.Array(Quantity.schema))),
  baseFeePerBlobGas: nullish(Schema.Array(Quantity.schema)),
  blobGasUsedRatio: nullish(Schema.Array(Schema.Number)),
};
/** The type of {@link schema}, under a name: what is built on it stays short. */
export interface schema extends Schema.Struct<typeof fields> {
  readonly Type: FeeHistory;
}

/**
 * Fees over a range of blocks starting at `oldestBlock`. The base fee arrays
 * have one more entry than the range: the fee of the block after it. `reward`
 * holds, per block, the priority fee at each requested percentile, and is
 * absent when none was requested.
 */
export const schema: schema = Schema.Struct(fields);
/** Fees over a range of blocks starting at `oldestBlock`. */
export interface FeeHistory extends Schema.Struct.Type<typeof fields> {}
