/** What a block read and wrote, per account, as `eth_getBlockAccessList` returns it (EIP-7928). */
import { Schema } from "effect";
import * as Address from "../../../primitives/Address.ts";
import * as Hex from "../../../primitives/Hex.ts";
import * as Word from "../../../internal/word.ts";
import * as Quantity from "../../../primitives/Quantity.ts";

// Every change carries the index of what made it: 0 for the system calls that
// open the block, then each transaction from 1, in the order of the block, and
// one more for what closes it, such as withdrawals.
const change = <Value extends Schema.Top>(value: Value) =>
  Schema.Array(Schema.Struct({ index: Quantity.numberSchema, value }));

const accountFields = {
  address: Address.wireSchema,
  storageChanges: Schema.Array(Schema.Struct({ key: Word.schema, changes: change(Word.schema) })),
  storageReads: Schema.Array(Word.schema),
  balanceChanges: change(Quantity.schema),
  nonceChanges: change(Quantity.numberSchema),
  codeChanges: Schema.Array(Schema.Struct({ index: Quantity.numberSchema, code: Hex.schema })),
};
/** The type of {@link accountSchema}, under a name: what is built on it stays short. */
export interface accountSchema extends Schema.Struct<typeof accountFields> {
  readonly Type: Account;
}

/** What a block did to one account. */
export const accountSchema: accountSchema = Schema.Struct(accountFields);
/** What a block did to one account. */
export interface Account extends Schema.Struct.Type<typeof accountFields> {}

/** The access list of a block. */
export const schema = Schema.Array(accountSchema);
/** The access list of a block. */
export type BlockAccessList = typeof schema.Type;
