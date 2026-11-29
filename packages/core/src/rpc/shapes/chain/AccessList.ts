/** EIP-2930 access lists: the addresses and storage slots a transaction declares it touches. */
import { Schema } from "effect";
import * as Address from "../../../primitives/Address.ts";
import * as Hash from "../../../primitives/Hash.ts";
import * as Quantity from "../../../primitives/Quantity.ts";
import { optional } from "../../../internal/schema.ts";

/** One account of an access list, with its storage slots. */
export const entrySchema = Schema.Struct({
  address: Address.wireSchema,
  storageKeys: Schema.Array(Hash.schema),
});
export type Entry = typeof entrySchema.Type;

/** An access list. */
export const schema = Schema.Array(entrySchema);
export type AccessList = typeof schema.Type;

/** What `eth_createAccessList` returns. `error` is set when the transaction would fail. */
export const resultSchema = Schema.Struct({
  accessList: schema,
  gasUsed: Quantity.schema,
  error: optional(Schema.String),
});
export type Result = typeof resultSchema.Type;
