/** The fork configuration a node runs, as `eth_config` returns it (EIP-7910). */
import { Schema } from "effect";
import * as Address from "../../../primitives/Address.ts";
import * as Hex from "../../../primitives/Hex.ts";
import * as Quantity from "../../../primitives/Quantity.ts";
import { nullish } from "../../../internal/schema.ts";

const Addresses = Schema.Record(Schema.String, Address.wireSchema);

const forkFields = {
  activationTime: nullish(Schema.Number),
  activationBlock: nullish(Schema.Number),
  blobSchedule: Schema.NullOr(
    Schema.Struct({
      baseFeeUpdateFraction: Schema.Number,
      max: Schema.Number,
      target: Schema.Number,
    }),
  ),
  chainId: Quantity.numberSchema,
  forkId: Hex.schema,
  precompiles: Addresses,
  systemContracts: Addresses,
};
/** The type of {@link forkSchema}, under a name: what is built on it stays short. */
export interface forkSchema extends Schema.Struct<typeof forkFields> {
  readonly Type: Fork;
}

/**
 * The configuration of one fork. It starts at `activationTime`, a Unix
 * timestamp, or on a chain whose forks go by height (Polygon) at the block
 * `activationBlock`. `blobSchedule` is `null` on a chain without blobs.
 */
export const forkSchema: forkSchema = Schema.Struct(forkFields);
/** The configuration of one fork. */
export interface Fork extends Schema.Struct.Type<typeof forkFields> {}

const fields = {
  current: Schema.NullOr(forkSchema),
  next: Schema.NullOr(forkSchema),
  last: Schema.NullOr(forkSchema),
};
/** The type of {@link schema}, under a name: what is built on it stays short. */
export interface schema extends Schema.Struct<typeof fields> {
  readonly Type: ChainConfig;
}

/** The fork in effect, the next one scheduled and the last one known, where there are any. */
export const schema: schema = Schema.Struct(fields);
/** The fork in effect, the next one scheduled and the last one known, where there are any. */
export interface ChainConfig extends Schema.Struct.Type<typeof fields> {}
