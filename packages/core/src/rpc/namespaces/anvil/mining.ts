/** `anvil_` methods that decide when blocks are mined. */
import { Schema } from "effect";
import { optional } from "../../../internal/schema.ts";
import type { _ } from "../../../internal/names.ts";
import * as Method from "../../Method.ts";
import * as MinedBlock from "../../shapes/node/MinedBlock.ts";
import * as MineOptions from "../../shapes/node/MineOptions.ts";
import * as Quantity from "../../../primitives/Quantity.ts";

const Null = Schema.Null;
const NullOr = Schema.NullOr;

/** Whether a block is mined as soon as a transaction arrives. */
export const getAutomine = Method.make()("anvil_getAutomine", [], Schema.Boolean);

/** Turns mining a block per transaction on or off. */
export const setAutomine = Method.make<[enabled: _]>()("anvil_setAutomine", [Schema.Boolean], Null);

/** The seconds between two blocks, or `null` when blocks are not mined on a timer. */
export const getIntervalMining = Method.make()(
  "anvil_getIntervalMining",
  [],
  NullOr(Schema.Number),
);

/**
 * Mines a block every given number of seconds rather than per transaction. 0
 * stops the timer and leaves nothing mining: {@link setAutomine} turns mining
 * per transaction back on.
 */
export const setIntervalMining = Method.make<[seconds: _]>()(
  "anvil_setIntervalMining",
  [Quantity.numberSchema],
  Null,
);

/** Whether mining is paused. */
export const getMiningPaused = Method.make()("anvil_getMiningPaused", [], Schema.Boolean);

/** Pauses or resumes mining, leaving its mode as it is. {@link mine} still mines. */
export const setMiningPaused = Method.make<[paused: _]>()(
  "anvil_setMiningPaused",
  [Schema.Boolean],
  Null,
);

/** Mines `blocks` blocks, one by default, their timestamps `interval` seconds apart if given. */
export const mine = Method.make<[blocks?: _, interval?: _]>()(
  "anvil_mine",
  [optional(Quantity.numberSchema), optional(Quantity.numberSchema)],
  Null,
);

/** Mines blocks and returns them, with what each of their transactions did. */
export const mineDetailed = Method.make<[options?: _]>()(
  "anvil_mine_detailed",
  [optional(MineOptions.schema)],
  Schema.Array(MinedBlock.schema),
);
