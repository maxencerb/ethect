/** State a call pretends is on chain, per account. */
import { Schema } from "effect";
import * as Address from "../../../primitives/Address.ts";
import * as Hex from "../../../primitives/Hex.ts";
import * as Quantity from "../../../primitives/Quantity.ts";
import { optional, record } from "../../../internal/schema.ts";
import * as Word from "../../../internal/word.ts";

const Storage = record(Word.schema, Word.schema);

const accountFields = {
  balance: optional(Quantity.schema),
  nonce: optional(Quantity.numberSchema),
  code: optional(Hex.schema),
  state: optional(Storage),
  stateDiff: optional(Storage),
  movePrecompileToAddress: optional(Address.wireSchema),
};
/** The type of {@link accountSchema}, under a name: what is built on it stays short. */
export interface accountSchema extends Schema.Struct<typeof accountFields> {
  readonly Type: Account;
}

/**
 * What to override on one account. `state` replaces its whole storage,
 * `stateDiff` only the slots given; a node rejects both at once.
 */
export const accountSchema: accountSchema = Schema.Struct(accountFields);
/** What to override on one account. */
export interface Account extends Schema.Struct.Type<typeof accountFields> {}

/** The type of {@link schema}, under a name: what is built on it stays short. */
export interface schema extends Schema.Codec<
  StateOverride,
  Schema.Record.Encoded<Address.wireSchema, accountSchema>
> {}

/** Overrides by account address. */
export const schema: schema = record(Address.wireSchema, accountSchema);
/** What to override, by account. */
export type StateOverride = { readonly [address: Address.Address]: Account };
