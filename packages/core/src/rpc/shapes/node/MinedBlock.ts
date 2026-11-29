/** A block as `anvil_mine_detailed` returns it: in full, with what its transactions did. */
import { Schema, Tuple } from "effect";
import * as Block from "../chain/Block.ts";
import * as Hex from "../../../primitives/Hex.ts";
import * as Transaction from "../chain/Transaction.ts";
import { optional } from "../../../internal/schema.ts";

// A transaction with the data its execution returned and, when it reverted,
// the reason as anvil decodes it.
const Executed = Transaction.schema.mapMembers(
  Tuple.map(
    Schema.fieldsAssign({ output: optional(Hex.schema), revertReason: optional(Schema.String) }),
  ),
);

/** A mined block whose transactions carry their `output` and `revertReason`. */
export const schema = Schema.Struct({
  ...Block.fullSchema.fields,
  transactions: Schema.Array(Executed),
});
export type MinedBlock = typeof schema.Type;
