/** How a test node is set up, as `anvil_nodeInfo` returns it. */
import { Schema } from "effect";
import * as Hash from "../../../primitives/Hash.ts";
import { bigintFromNumber, nullish, optional } from "../../../internal/schema.ts";
import * as Quantity from "../../../primitives/Quantity.ts";

const NullOr = Schema.NullOr;

const fields = {
  currentBlockNumber: Quantity.schema,
  currentBlockTimestamp: bigintFromNumber,
  currentBlockHash: Hash.schema,
  hardFork: Schema.String,
  transactionOrder: Schema.Literals(["fees", "fifo"]),
  environment: Schema.Struct({
    baseFee: Quantity.schema,
    chainId: Schema.Number,
    gasLimit: Quantity.schema,
    gasPrice: Quantity.schema,
  }),
  forkConfig: Schema.Struct({
    forkUrl: NullOr(Schema.String),
    forkBlockNumber: NullOr(bigintFromNumber),
    forkRetryBackoff: NullOr(Schema.Number),
  }),
  network: nullish(Schema.String),
  blobParams: optional(
    Schema.Struct({
      targetBlobCount: Schema.Number,
      maxBlobCount: Schema.Number,
      updateFraction: Quantity.schema,
      minBlobFee: Quantity.schema,
      maxBlobsPerTx: Schema.Number,
      blobBaseCost: Schema.Number,
    }),
  ),
};
/** The type of {@link schema}, under a name: what is built on it stays short. */
export interface schema extends Schema.Struct<typeof fields> {
  readonly Type: NodeInfo;
}

/**
 * The node's head, hard fork and fees, and the endpoint it forks. The fields
 * of `forkConfig` are `null` unless the node is a fork; `forkRetryBackoff` is
 * in milliseconds. anvil sends the timestamp, the chain id, the fork fields
 * and the blob counts as JSON numbers, and the rest as quantities: block
 * numbers and timestamps are `bigint`s either way.
 */
export const schema: schema = Schema.Struct(fields);
/** The node's head, hard fork and fees, and the endpoint it forks. */
export interface NodeInfo extends Schema.Struct.Type<typeof fields> {}
