/** What history a node keeps, as `eth_capabilities` returns it. */
import { Schema } from "effect";
import * as Hash from "../../../primitives/Hash.ts";
import * as Quantity from "../../../primitives/Quantity.ts";
import { optional } from "../../../internal/schema.ts";

const resourceFields = {
  disabled: Schema.Boolean,
  oldestBlock: optional(Quantity.schema),
  deleteStrategy: optional(
    Schema.Struct({ type: Schema.String, retentionBlocks: optional(Quantity.schema) }),
  ),
};
/** The type of {@link resourceSchema}, under a name: what is built on it stays short. */
export interface resourceSchema extends Schema.Struct<typeof resourceFields> {
  readonly Type: Resource;
}

/** Whether a kind of data is served, from which block, and how old data is dropped. */
export const resourceSchema: resourceSchema = Schema.Struct(resourceFields);
/** Whether a kind of data is served, from which block, and how old data is dropped. */
export interface Resource extends Schema.Struct.Type<typeof resourceFields> {}

const fields = {
  head: Schema.Struct({ number: Quantity.schema, hash: Hash.schema }),
  state: resourceSchema,
  tx: resourceSchema,
  logs: resourceSchema,
  receipts: resourceSchema,
  blocks: resourceSchema,
  stateproofs: resourceSchema,
};
/** The type of {@link schema}, under a name: what is built on it stays short. */
export interface schema extends Schema.Struct<typeof fields> {
  readonly Type: Capabilities;
}

/** The node's head and its retention of each kind of data. */
export const schema: schema = Schema.Struct(fields);
/** The node's head and its retention of each kind of data. */
export interface Capabilities extends Schema.Struct.Type<typeof fields> {}
