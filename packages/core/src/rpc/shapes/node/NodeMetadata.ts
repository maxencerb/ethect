/** What identifies a test node, as `anvil_metadata` returns it. */
import { Schema } from "effect";
import * as Hash from "../../../primitives/Hash.ts";
import * as Hex from "../../../primitives/Hex.ts";
import { bigintFromNumber, nullish, record } from "../../../internal/schema.ts";

const fields = {
  clientVersion: Schema.String,
  clientSemver: nullish(Schema.String),
  clientCommitSha: nullish(Schema.String),
  chainId: Schema.Number,
  instanceId: Hash.schema,
  latestBlockNumber: bigintFromNumber,
  latestBlockHash: Hash.schema,
  forkedNetwork: Schema.NullOr(
    Schema.Struct({
      chainId: Schema.Number,
      forkBlockNumber: bigintFromNumber,
      forkBlockHash: Hash.schema,
    }),
  ),
  snapshots: record(Hex.schema, Schema.Tuple([bigintFromNumber, Hash.schema])),
};
/** The type of {@link schema}, under a name: what is built on it stays short. */
export interface schema extends Schema.Struct<typeof fields> {
  readonly Type: NodeMetadata;
}

/**
 * The node's version, chain and head. `forkedNetwork` says where the chain was
 * forked from, when it was; `snapshots` holds, by snapshot id, the number and
 * hash of the block each was taken at. anvil sends chain ids and block numbers
 * as JSON numbers here; block numbers are `bigint`s all the same.
 */
export const schema: schema = Schema.Struct(fields);
/** The node's version, chain and head. */
export interface NodeMetadata extends Schema.Struct.Type<typeof fields> {}
