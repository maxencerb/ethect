/** An account's state, as `eth_getAccount` returns it. */
import { Schema } from "effect";
import * as Hash from "../../../primitives/Hash.ts";
import * as Quantity from "../../../primitives/Quantity.ts";

const fields = {
  nonce: Quantity.numberSchema,
  balance: Quantity.schema,
  storageRoot: Hash.schema,
  codeHash: Hash.schema,
};
/** The type of {@link schema}, under a name: what is built on it stays short. */
export interface schema extends Schema.Struct<typeof fields> {
  readonly Type: Account;
}

/** The four fields of an account in the state trie. */
export const schema: schema = Schema.Struct(fields);
/** The four fields of an account in the state trie. */
export interface Account extends Schema.Struct.Type<typeof fields> {}
