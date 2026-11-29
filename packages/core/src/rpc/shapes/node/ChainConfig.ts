/** The fork configuration a node runs, as `eth_config` returns it (EIP-7910). */
import { Schema } from "effect";
import * as Address from "../../../primitives/Address.ts";
import * as Hex from "../../../primitives/Hex.ts";
import * as Quantity from "../../../primitives/Quantity.ts";
import { nullish } from "../../../internal/schema.ts";

const Addresses = Schema.Record(Schema.String, Address.wireSchema);

/**
 * The configuration of one fork. It starts at `activationTime`, a Unix
 * timestamp, or on a chain whose forks go by height (Polygon) at the block
 * `activationBlock`. `blobSchedule` is `null` on a chain without blobs.
 */
export const forkSchema = Schema.Struct({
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
});
export type Fork = typeof forkSchema.Type;

/** The fork in effect, the next one scheduled and the last one known, where there are any. */
export const schema = Schema.Struct({
  current: Schema.NullOr(forkSchema),
  next: Schema.NullOr(forkSchema),
  last: Schema.NullOr(forkSchema),
});
export type ChainConfig = typeof schema.Type;
