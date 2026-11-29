/** A validator withdrawal pushed by the consensus layer (EIP-4895). */
import { Schema } from "effect";
import * as Address from "../../../primitives/Address.ts";
import * as Quantity from "../../../primitives/Quantity.ts";

/** A withdrawal. `amount` is in gwei. */
export const schema = Schema.Struct({
  index: Quantity.schema,
  validatorIndex: Quantity.schema,
  address: Address.wireSchema,
  amount: Quantity.schema,
});
export type Withdrawal = typeof schema.Type;
