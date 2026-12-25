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
/** Topics to match, by position: a hash, several alternatives, or `null` for any value. */
export type Topics = typeof topicsSchema.Type;

const fields = {
  address: optional(Schema.Union([Address.wireSchema, Schema.Array(Address.wireSchema)])),
  topics: optional(topicsSchema),
  fromBlock: optional(BlockId.numberOrTagSchema),
  toBlock: optional(BlockId.numberOrTagSchema),
  blockHash: optional(Hash.schema),
};
/** The type of {@link schema}, under a name: what is built on it stays short. */
export interface schema extends Schema.Struct<typeof fields> {
  readonly Type: Filter;
}

/**
 * Which logs to match: from one contract or several, by topics, over a range
 * of blocks or in the one block with `blockHash`.
 */
export const schema: schema = Schema.Struct(fields);
/**
 * Which logs to match: from one contract or several, by topics, over a range of blocks or in the
 * one block with `blockHash`.
 */
export interface Filter extends Schema.Struct.Type<typeof fields> {}
