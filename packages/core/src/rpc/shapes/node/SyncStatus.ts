/** What `eth_syncing` and the `syncing` subscription report. */
import { Schema, SchemaGetter } from "effect";
import { bigintFromNumber, nullish } from "../../../internal/schema.ts";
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
 * How far a syncing node has come: at least one of the three blocks. Erigon 2 does not say where
 * it started, a Cosmos chain what the highest block is, and Arbitrum only the block it has reached.
 */
export const progressSchema: progressSchema = Schema.Struct(progressFields).check(
  Schema.makeFilter(
    ({ startingBlock, currentBlock, highestBlock }) =>
      (startingBlock ?? currentBlock ?? highestBlock) !== undefined,
    { expected: "a startingBlock, a currentBlock or a highestBlock" },
  ),
);
/** How far a syncing node has come: at least one of the three blocks. */
export interface Progress extends Schema.Struct.Type<typeof progressFields> {}

// An object that says the node is in sync, whatever else it says.
const inSync = Schema.Struct({ syncing: Schema.Literal(false) }).pipe(
  Schema.decodeTo(Schema.Literal(false), {
    decode: SchemaGetter.transform(() => false as const),
    encode: SchemaGetter.transform(() => ({ syncing: false as const })),
  }),
);

// Arbitrum's progress counts messages, and `blockNum` is the number of its latest block.
const nitro = Schema.Struct({ blockNum: bigintFromNumber }).pipe(
  Schema.decodeTo(Schema.toType(progressSchema), {
    decode: SchemaGetter.transform(({ blockNum }) => ({ currentBlock: blockNum })),
    encode: SchemaGetter.transform(({ currentBlock = 0n }) => ({ blockNum: currentBlock })),
  }),
);

const members = [Schema.Literal(false), inSync, progressSchema, nitro] as const;
/** The type of {@link schema}, under a name: what is built on it stays short. */
export interface schema extends Schema.Union<typeof members> {
  readonly Type: SyncStatus;
}

/** `false` once the node is in sync, its progress otherwise. */
export const schema: schema = Schema.Union(members);
/** `false` for a node that is not syncing, else how far it has come. */
export type SyncStatus = false | Progress;
