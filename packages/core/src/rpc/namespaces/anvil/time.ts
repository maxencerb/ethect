/** `anvil_` methods that read and move the chain's clock. */
import { Schema } from "effect";
import { bigintFromNumber } from "../../../internal/schema.ts";
import type { _ } from "../../../internal/names.ts";
import * as Method from "../../Method.ts";
import * as Quantity from "../../../primitives/Quantity.ts";

const Null = Schema.Null;

/** The timestamp of the genesis block, in seconds. */
export const getGenesisTime = Method.make()("anvil_getGenesisTime", [], bigintFromNumber);

/** The real time at which the latest block became the head, in milliseconds. */
export const getLastBlockWallTime = Method.make()("anvil_getLastBlockWallTime", [], Schema.Number);

/**
 * Moves the clock forward by a number of seconds; returns how many seconds the
 * chain's clock is now ahead of the real one, negative when it is behind.
 */
export const increaseTime = Method.make<[seconds: _]>()(
  "anvil_increaseTime",
  [Quantity.numberSchema],
  Schema.Number,
);

/**
 * Sets the clock to a timestamp in seconds, or in milliseconds when it is
 * above 1e12; returns how many seconds forward that moved it.
 */
export const setTime = Method.make<[timestamp: _]>()(
  "anvil_setTime",
  [Quantity.schema],
  Schema.Number,
);

/** Sets the timestamp of the next block, in seconds. */
export const setNextBlockTimestamp = Method.make<[timestamp: _]>()(
  "anvil_setNextBlockTimestamp",
  [Quantity.schema],
  Null,
);

/** Makes every block's timestamp a fixed number of seconds after the one before. */
export const setBlockTimestampInterval = Method.make<[seconds: _]>()(
  "anvil_setBlockTimestampInterval",
  [Quantity.numberSchema],
  Null,
);

/** Removes the interval between block timestamps. `false` if none was set. */
export const removeBlockTimestampInterval = Method.make()(
  "anvil_removeBlockTimestampInterval",
  [],
  Schema.Boolean,
);
