/** How a call names the block it is about. */
import { Schema } from "effect";
import * as Hash from "../../primitives/Hash.ts";
import * as Quantity from "../../primitives/Quantity.ts";
import { optional } from "../../internal/schema.ts";

/** A block named by its place in the chain rather than its number. */
export const tagSchema = Schema.Literals(["latest", "earliest", "pending", "safe", "finalized"]);
export type Tag = typeof tagSchema.Type;

/** A block number or a tag. */
export const numberOrTagSchema = Schema.Union([Quantity.schema, tagSchema]);
export type NumberOrTag = typeof numberOrTagSchema.Type;

/**
 * A block number, a tag, or (EIP-1898) an object naming the block by number or
 * by hash. With `requireCanonical` the node refuses a block that is not on the
 * canonical chain.
 */
export const schema = Schema.Union([
  Quantity.schema,
  tagSchema,
  Schema.Struct({ blockNumber: Quantity.schema }),
  Schema.Struct({
    blockHash: Hash.schema,
    requireCanonical: optional(Schema.Boolean),
  }),
]);
export type BlockId = typeof schema.Type;
