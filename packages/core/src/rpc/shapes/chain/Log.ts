/** Event logs. */
import { Schema } from "effect";
import * as Address from "../../../primitives/Address.ts";
import * as Hash from "../../../primitives/Hash.ts";
import * as Hex from "../../../primitives/Hex.ts";
import { nullish, optional } from "../../../internal/schema.ts";
import * as Quantity from "../../../primitives/Quantity.ts";

const fields = {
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
};
/** The type of {@link schema}, under a name: what is built on it stays short. */
export interface schema extends Schema.Struct<typeof fields> {
  readonly Type: Log;
}

/**
 * A log. Its place in the chain is `null` while its transaction is pending,
 * and `removed` is set when a reorg dropped the block it was in.
 */
export const schema: schema = Schema.Struct(fields);
/** A log, decoded. */
export interface Log extends Schema.Struct.Type<typeof fields> {}
