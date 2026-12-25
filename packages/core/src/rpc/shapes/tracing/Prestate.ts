/** The `prestateTracer`: the accounts an execution touched, as they were before it. */
import { Schema } from "effect";
import * as Hash from "../../../primitives/Hash.ts";
import * as Hex from "../../../primitives/Hex.ts";
import { count, nullish, optional, record } from "../../../internal/schema.ts";
import * as Quantity from "../../../primitives/Quantity.ts";

const config = {
  disableCode: optional(Schema.Boolean),
  disableStorage: optional(Schema.Boolean),
};

/** `disableCode` and `disableStorage` leave the code and the storage out of every account. */
export const configSchema = Schema.Struct({ diffMode: optional(Schema.Literal(false)), ...config });
/** `disableCode` and `disableStorage` leave the code and the storage out of every account. */
export type Config = typeof configSchema.Type;

/** The config of diff mode, which returns what the execution changed: a {@link Diff}. */
export const diffConfigSchema = Schema.Struct({ diffMode: Schema.Literal(true), ...config });
/** The config of diff mode, which returns what the execution changed: a `Diff`. */
export type DiffConfig = typeof diffConfigSchema.Type;

const accountFields = {
  balance: nullish(Quantity.schema),
  nonce: nullish(count),
  code: nullish(Hex.schema),
  codeHash: nullish(Hash.schema),
  storage: nullish(record(Hash.schema, Hash.schema)),
};
/** The type of {@link accountSchema}, under a name: what is built on it stays short. */
export interface accountSchema extends Schema.Struct<typeof accountFields> {
  readonly Type: Account;
}

/** The state of one account. A field is absent when it is empty, or unchanged in a diff. */
export const accountSchema: accountSchema = Schema.Struct(accountFields);
/** The state of one account. */
export interface Account extends Schema.Struct.Type<typeof accountFields> {}

/** The accounts touched, by address, with the storage slots that were read or written. */
export const schema = record(Hex.sized(20), accountSchema);
/** The accounts touched, by address, with the storage slots that were read or written. */
export type Prestate = typeof schema.Type;

/**
 * The accounts an execution changed: as they were in `pre`, and what became of
 * them in `post`. An account it created is only in `post`, one it destroyed
 * only in `pre`.
 */
export const diffSchema = Schema.Struct({ pre: schema, post: schema });
/** The accounts an execution changed: as they were in `pre`, and what became of them in `post`. */
export type Diff = typeof diffSchema.Type;
