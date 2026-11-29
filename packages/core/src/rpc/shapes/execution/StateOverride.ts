/** State a call pretends is on chain, per account. */
import { Schema } from "effect";
import * as Address from "../../../primitives/Address.ts";
import * as Hex from "../../../primitives/Hex.ts";
import * as Quantity from "../../../primitives/Quantity.ts";
import { optional, record } from "../../../internal/schema.ts";
import * as Word from "../../../internal/word.ts";

const Storage = record(Word.schema, Word.schema);

/**
 * What to override on one account. `state` replaces its whole storage,
 * `stateDiff` only the slots given; a node rejects both at once.
 */
export const accountSchema = Schema.Struct({
  balance: optional(Quantity.schema),
  nonce: optional(Quantity.numberSchema),
  code: optional(Hex.schema),
  state: optional(Storage),
  stateDiff: optional(Storage),
  movePrecompileToAddress: optional(Address.wireSchema),
});
export type Account = typeof accountSchema.Type;

/** Overrides by account address. */
export const schema = record(Address.wireSchema, accountSchema);
export type StateOverride = typeof schema.Type;
