/** A validator withdrawal pushed by the consensus layer (EIP-4895). */
import { Schema } from "effect";
import * as Address from "../../../primitives/Address.ts";
import * as Quantity from "../../../primitives/Quantity.ts";

const fields = {
  index: Quantity.schema,
  validatorIndex: Quantity.schema,
  address: Address.wireSchema,
  amount: Quantity.schema,
};
/** The type of {@link schema}, under a name: what is built on it stays short. */
export interface schema extends Schema.Struct<typeof fields> {
  readonly Type: Withdrawal;
}

/** A withdrawal. `amount` is in gwei. */
export const schema: schema = Schema.Struct(fields);
/** A withdrawal of a validator. `amount` is in gwei. */
export interface Withdrawal extends Schema.Struct.Type<typeof fields> {}
