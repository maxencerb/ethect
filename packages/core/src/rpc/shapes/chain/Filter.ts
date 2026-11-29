/** Log filters, for `eth_getLogs`, `eth_newFilter` and the `logs` subscription. */
import { Schema } from "effect";
import * as Address from "../../../primitives/Address.ts";
import * as BlockId from "../BlockId.ts";
import * as Hash from "../../../primitives/Hash.ts";
import { optional } from "../../../internal/schema.ts";

/**
 * Topics to match, by position: a hash, several alternatives, or `null` for
 * any value.
 */
export const topicsSchema = Schema.Array(
  Schema.NullOr(Schema.Union([Hash.schema, Schema.Array(Hash.schema)])),
);
export type Topics = typeof topicsSchema.Type;

/**
 * Which logs to match: from one contract or several, by topics, over a range
 * of blocks or in the one block with `blockHash`.
 */
export const schema = Schema.Struct({
  address: optional(Schema.Union([Address.wireSchema, Schema.Array(Address.wireSchema)])),
  topics: optional(topicsSchema),
  fromBlock: optional(BlockId.numberOrTagSchema),
  toBlock: optional(BlockId.numberOrTagSchema),
  blockHash: optional(Hash.schema),
});
export type Filter = typeof schema.Type;
