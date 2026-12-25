/** What `eth_syncing` and the `syncing` subscription report. */
import { Schema } from "effect";
import { nullish } from "../../../internal/schema.ts";
import * as Quantity from "../../../primitives/Quantity.ts";

const progressFields = {
  startingBlock: nullish(Quantity.schema),
  currentBlock: nullish(Quantity.schema),
  highestBlock: nullish(Quantity.schema),
};
/** The type of {@link progressSchema}, under a name: what is built on it stays short. */
export interface progressSchema extends Schema.Struct<typeof progressFields> {
  readonly Type: Progress;
}

/**
 * How far a syncing node has come, in what it says of it. Erigon 2 does not say where it started,
 * a Cosmos chain what the highest block is, and Arbitrum counts messages: none of the three is there.
 */
export const progressSchema: progressSchema = Schema.Struct(progressFields);
export interface Progress extends Schema.Struct.Type<typeof progressFields> {}

const members = [Schema.Literal(false), progressSchema] as const;
/** The type of {@link schema}, under a name: what is built on it stays short. */
export interface schema extends Schema.Union<typeof members> {
  readonly Type: SyncStatus;
}

/** `false` once the node is in sync, its progress otherwise. */
export const schema: schema = Schema.Union(members);
export type SyncStatus = false | Progress;
