/** Event logs. */
import { Schema } from "effect";
import * as Address from "../../../primitives/Address.ts";
import * as Hash from "../../../primitives/Hash.ts";
import * as Hex from "../../../primitives/Hex.ts";
import { nullish, optional } from "../../../internal/schema.ts";
import * as Quantity from "../../../primitives/Quantity.ts";

/**
 * A log. Its place in the chain is `null` while its transaction is pending,
 * and `removed` is set when a reorg dropped the block it was in.
 */
export const schema = Schema.Struct({
  address: Address.wireSchema,
  topics: Schema.Array(Hash.schema),
  data: Hex.schema,
  blockHash: Schema.NullOr(Hash.schema),
  blockNumber: Schema.NullOr(Quantity.schema),
  blockTimestamp: nullish(Quantity.schema),
  transactionHash: Schema.NullOr(Hash.schema),
  transactionIndex: Schema.NullOr(Quantity.numberSchema),
  logIndex: Schema.NullOr(Quantity.numberSchema),
  removed: optional(Schema.Boolean),
});
/** A log, decoded. */
export interface Log extends Schema.Schema.Type<typeof schema> {}
