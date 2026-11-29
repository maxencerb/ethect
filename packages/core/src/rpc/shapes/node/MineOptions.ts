/** What to mine, for `evm_mine`, `evm_mine_detailed` and `anvil_mine_detailed`. */
import { Schema } from "effect";
import * as Quantity from "../../../primitives/Quantity.ts";
import { optional } from "../../../internal/schema.ts";

/**
 * How many blocks to mine, one by default, and the timestamp of the first.
 * `blocks` is a JSON number on the wire: anvil refuses a quantity there.
 */
export const schema = Schema.Struct({
  timestamp: optional(Quantity.schema),
  blocks: optional(Schema.Number),
});
export type MineOptions = typeof schema.Type;
