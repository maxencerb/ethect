/** EIP-7702 authorizations: an account's signed permission to run a contract's code as its own. */
import { Schema } from "effect";
import * as Address from "../../../primitives/Address.ts";
import * as Hex from "../../../primitives/Hex.ts";
import * as Quantity from "../../../primitives/Quantity.ts";

/** A signed authorization. A `chainId` of 0 is valid on every chain. */
export const schema = Schema.Struct({
  chainId: Quantity.numberSchema,
  nonce: Quantity.numberSchema,
  address: Address.wireSchema,
  yParity: Quantity.numberSchema,
  r: Hex.schema,
  s: Hex.schema,
});
export type Authorization = typeof schema.Type;

/** The authorizations of a transaction. */
export const listSchema = Schema.Array(schema);
export type List = typeof listSchema.Type;
