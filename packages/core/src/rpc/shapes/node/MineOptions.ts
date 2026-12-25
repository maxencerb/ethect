/** What to mine, for `evm_mine`, `evm_mine_detailed` and `anvil_mine_detailed`. */
import { Schema } from "effect";
import * as Quantity from "../../../primitives/Quantity.ts";
import { optional } from "../../../internal/schema.ts";

const fields = {
  timestamp: optional(Quantity.schema),
  blocks: optional(Schema.Number),
};
/** The type of {@link schema}, under a name: what is built on it stays short. */
export interface schema extends Schema.Struct<typeof fields> {
  readonly Type: MineOptions;
}

/**
 * How many blocks to mine, one by default, and the timestamp of the first.
 * `blocks` is a JSON number on the wire: anvil refuses a quantity there.
 */
export const schema: schema = Schema.Struct(fields);
/** How many blocks to mine, one by default, and the timestamp of the first. */
export interface MineOptions extends Schema.Struct.Type<typeof fields> {}
