/** How a call names the block it is about. */
import { Schema } from "effect";
import * as Hash from "../../primitives/Hash.ts";
import type { Hex } from "../../primitives/Hex.ts";
import * as Quantity from "../../primitives/Quantity.ts";
import { optional } from "../../internal/schema.ts";

/** A block named by its place in the chain rather than its number. */
export const tagSchema = Schema.Literals(["latest", "earliest", "pending", "safe", "finalized"]);
/** A block named by its place in the chain rather than its number. */
export type Tag = typeof tagSchema.Type;

const numberOrTag = [Quantity.schema, tagSchema] as const;
/** The type of {@link numberOrTagSchema}, under a name: what is built on it stays short. */
export interface numberOrTagSchema extends Schema.Union<typeof numberOrTag> {
  readonly Type: NumberOrTag;
}

/** A block number or a tag. */
export const numberOrTagSchema: numberOrTagSchema = Schema.Union(numberOrTag);
/** A block by its number, or by its place in the chain. */
export type NumberOrTag = bigint | Tag;

const members = [
  ...numberOrTag,
  Schema.Struct({ blockNumber: Quantity.schema }),
  Schema.Struct({
    blockHash: Hash.schema,
    requireCanonical: optional(Schema.Boolean),
  }),
] as const;
/** The type of {@link schema}, under a name: what is built on it stays short. */
export interface schema extends Schema.Union<typeof members> {
  readonly Type: BlockId;
}

/**
 * A block number, a tag, or (EIP-1898) an object naming the block by number or
 * by hash. With `requireCanonical` the node refuses a block that is not on the
 * canonical chain.
 */
export const schema: schema = Schema.Union(members);
/** A block by its number, its place in the chain or its hash. */
export type BlockId =
  | NumberOrTag
  | { readonly blockNumber: bigint }
  | { readonly blockHash: Hex; readonly requireCanonical?: boolean };
