/** EIP-2930 access lists: the addresses and storage slots a transaction declares it touches. */
import { Schema } from "effect";
import * as Address from "../../../primitives/Address.ts";
import * as Hash from "../../../primitives/Hash.ts";
import * as Quantity from "../../../primitives/Quantity.ts";
import { optional } from "../../../internal/schema.ts";

const entryFields = {
  address: Address.wireSchema,
  storageKeys: Schema.Array(Hash.schema),
};
/** The type of {@link entrySchema}, under a name: what is built on it stays short. */
export interface entrySchema extends Schema.Struct<typeof entryFields> {
  readonly Type: Entry;
}

/** One account of an access list, with its storage slots. */
export const entrySchema: entrySchema = Schema.Struct(entryFields);
/** One account of an access list, with its storage slots. */
export interface Entry extends Schema.Struct.Type<typeof entryFields> {}

/** An access list. */
export const schema = Schema.Array(entrySchema);
/** An access list. */
export type AccessList = typeof schema.Type;

const resultFields = {
  accessList: schema,
  gasUsed: Quantity.schema,
  error: optional(Schema.String),
};
/** The type of {@link resultSchema}, under a name: what is built on it stays short. */
export interface resultSchema extends Schema.Struct<typeof resultFields> {
  readonly Type: Result;
}

/** What `eth_createAccessList` returns. `error` is set when the transaction would fail. */
export const resultSchema: resultSchema = Schema.Struct(resultFields);
/** What `eth_createAccessList` returns. */
export interface Result extends Schema.Struct.Type<typeof resultFields> {}
