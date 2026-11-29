/** `anvil_` methods that save, restore and rewrite the chain. */
import { Schema } from "effect";
import * as Hex from "../../../primitives/Hex.ts";
import { optional } from "../../../internal/schema.ts";
import type { _ } from "../../../internal/names.ts";
import * as Method from "../../Method.ts";
import * as Quantity from "../../../primitives/Quantity.ts";
import * as TransactionRequest from "../../shapes/execution/TransactionRequest.ts";

const Null = Schema.Null;

const SnapshotId = Hex.schema;

/** Saves the state of the chain; returns the id to {@link revert} to. */
export const snapshot = Method.make()("anvil_snapshot", [], SnapshotId);

/**
 * Brings the chain back to a snapshot, which is spent with every snapshot
 * taken after it. `false` if the node does not know it.
 */
export const revert = Method.make<[id: _]>()("anvil_revert", [SnapshotId], Schema.Boolean);

/**
 * The state of the chain as one blob, for {@link loadState}. With `true` it
 * holds the state at every block, not only at the latest.
 */
export const dumpState = Method.make<[preserveHistory?: _]>()(
  "anvil_dumpState",
  [optional(Schema.Boolean)],
  Hex.schema,
);

/**
 * Merges a state from {@link dumpState} into the chain, whose head becomes the
 * block the state was dumped at.
 */
export const loadState = Method.make<[state: _]>()("anvil_loadState", [Hex.schema], Schema.Boolean);

/** Removes the latest blocks, one by default. */
export const rollback = Method.make<[depth?: _]>()(
  "anvil_rollback",
  [optional(Quantity.numberSchema)],
  Null,
);

/**
 * Replaces the latest `depth` blocks with new ones. Each transaction, as a
 * request or signed and encoded, comes with the position of the new block to
 * put it in, 0 for the first. Both numbers are JSON numbers on the wire.
 * anvil removes the blocks first and leaves out, without an error, a
 * transaction its sender can no longer pay for.
 */
export const reorg = Method.make<[depth: _, transactions: _]>()(
  "anvil_reorg",
  [
    Schema.Number,
    Schema.Array(
      Schema.Tuple([Schema.Union([TransactionRequest.schema, Hex.schema]), Schema.Number]),
    ),
  ],
  Null,
);
