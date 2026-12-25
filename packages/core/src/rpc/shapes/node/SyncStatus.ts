/** What `eth_syncing` and the `syncing` subscription report. */
import { Schema } from "effect";
import { nullish } from "../../../internal/schema.ts";
import * as Quantity from "../../../primitives/Quantity.ts";

/**
 * How far a syncing node has come, in what it says of it. Erigon 2 does not say where it started,
 * a Cosmos chain what the highest block is, and Arbitrum counts messages: none of the three is there.
 */
export const progressSchema = Schema.Struct({
  startingBlock: nullish(Quantity.schema),
  currentBlock: nullish(Quantity.schema),
  highestBlock: nullish(Quantity.schema),
});
export type Progress = typeof progressSchema.Type;

/** `false` once the node is in sync, its progress otherwise. */
export const schema = Schema.Union([Schema.Literal(false), progressSchema]);
export type SyncStatus = typeof schema.Type;
