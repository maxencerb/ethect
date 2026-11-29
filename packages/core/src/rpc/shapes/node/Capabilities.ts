/** What history a node keeps, as `eth_capabilities` returns it. */
import { Schema } from "effect";
import * as Hash from "../../../primitives/Hash.ts";
import * as Quantity from "../../../primitives/Quantity.ts";
import { optional } from "../../../internal/schema.ts";

/** Whether a kind of data is served, from which block, and how old data is dropped. */
export const resourceSchema = Schema.Struct({
  disabled: Schema.Boolean,
  oldestBlock: optional(Quantity.schema),
  deleteStrategy: optional(
    Schema.Struct({ type: Schema.String, retentionBlocks: optional(Quantity.schema) }),
  ),
});
export type Resource = typeof resourceSchema.Type;

/** The node's head and its retention of each kind of data. */
export const schema = Schema.Struct({
  head: Schema.Struct({ number: Quantity.schema, hash: Hash.schema }),
  state: resourceSchema,
  tx: resourceSchema,
  logs: resourceSchema,
  receipts: resourceSchema,
  blocks: resourceSchema,
  stateproofs: resourceSchema,
});
export type Capabilities = typeof schema.Type;
