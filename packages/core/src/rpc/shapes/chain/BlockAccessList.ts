/**
 * What a block read and wrote, per account, as `eth_getBlockAccessList` returns it (EIP-7928).
 *
 * geth calls some fields otherwise than the specification does. Each struct below is read with
 * the names of the specification, else with those of geth, and written with the first.
 */
import { Schema } from "effect";
import * as Address from "../../../primitives/Address.ts";
import * as Hex from "../../../primitives/Hex.ts";
import * as Word from "../../../internal/word.ts";
import * as Quantity from "../../../primitives/Quantity.ts";

// What made a change: 0 is for what opens the block, then each transaction from 1, in the order
// of the block, and one more for what closes it, such as withdrawals.
const index = Quantity.numberSchema;

const word = Schema.Struct({ index, value: Word.schema });
const balance = Schema.Struct({ index, value: Quantity.schema });
const nonce = Schema.Struct({ index, value: Quantity.numberSchema });
const code = Schema.Struct({ index, code: Hex.schema });

const words = Schema.Union([
  word,
  word.pipe(Schema.encodeKeys({ index: "blockAccessIndex", value: "postValue" })),
]);
const slot = Schema.Struct({ key: Word.schema, changes: Schema.Array(words) });
const slots = Schema.Union([
  slot,
  slot.pipe(Schema.encodeKeys({ key: "slot", changes: "slotChanges" })),
]);
const balances = Schema.Union([
  balance,
  balance.pipe(Schema.encodeKeys({ index: "blockAccessIndex", value: "postBalance" })),
]);
const nonces = Schema.Union([
  nonce,
  nonce.pipe(Schema.encodeKeys({ index: "blockAccessIndex", value: "postNonce" })),
]);
const codes = Schema.Union([
  code,
  code.pipe(Schema.encodeKeys({ index: "blockAccessIndex", code: "newCode" })),
]);

const accountFields = {
  address: Address.wireSchema,
  storageChanges: Schema.Array(slots),
  storageReads: Schema.Array(Word.schema),
  balanceChanges: Schema.Array(balances),
  nonceChanges: Schema.Array(nonces),
  codeChanges: Schema.Array(codes),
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
