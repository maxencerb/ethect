/** An account's state, as `eth_getAccount` returns it. */
import { Schema } from "effect";
import * as Hash from "../../../primitives/Hash.ts";
import * as Quantity from "../../../primitives/Quantity.ts";

/** The four fields of an account in the state trie. */
export const schema = Schema.Struct({
  nonce: Quantity.numberSchema,
  balance: Quantity.schema,
  storageRoot: Hash.schema,
  codeHash: Hash.schema,
});
export type Account = typeof schema.Type;
