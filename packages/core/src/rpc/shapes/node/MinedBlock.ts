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

const fields = {
  ...Block.fullSchema.fields,
  transactions: Schema.Array(Executed),
};
/** The type of {@link schema}, under a name: what is built on it stays short. */
export interface schema extends Schema.Struct<typeof fields> {
  readonly Type: MinedBlock;
}

/** A mined block whose transactions carry their `output` and `revertReason`. */
export const schema: schema = Schema.Struct(fields);
/** A mined block whose transactions carry their `output` and `revertReason`. */
export interface MinedBlock extends Schema.Struct.Type<typeof fields> {}
