/** The `prestateTracer`: the accounts an execution touched, as they were before it. */
import { Schema } from "effect";
import * as Hash from "../../../primitives/Hash.ts";
import * as Hex from "../../../primitives/Hex.ts";
import { nullish, optional, record } from "../../../internal/schema.ts";
import * as Quantity from "../../../primitives/Quantity.ts";

const config = {
  disableCode: optional(Schema.Boolean),
  disableStorage: optional(Schema.Boolean),
};

/** `disableCode` and `disableStorage` leave the code and the storage out of every account. */
export const configSchema = Schema.Struct({ diffMode: optional(Schema.Literal(false)), ...config });
export type Config = typeof configSchema.Type;

/** The config of diff mode, which returns what the execution changed: a {@link Diff}. */
export const diffConfigSchema = Schema.Struct({ diffMode: Schema.Literal(true), ...config });
export type DiffConfig = typeof diffConfigSchema.Type;

/** The state of one account. A field is absent when it is empty, or unchanged in a diff. */
export const accountSchema = Schema.Struct({
  balance: nullish(Quantity.schema),
  nonce: nullish(Schema.Number),
  code: nullish(Hex.schema),
  codeHash: nullish(Hash.schema),
  storage: nullish(record(Hash.schema, Hash.schema)),
});
export type Account = typeof accountSchema.Type;

/** The accounts touched, by address, with the storage slots that were read or written. */
export const schema = record(Hex.sized(20), accountSchema);
export type Prestate = typeof schema.Type;

/**
 * The accounts an execution changed: as they were in `pre`, and what became of
 * them in `post`. An account it created is only in `post`, one it destroyed
 * only in `pre`.
 */
export const diffSchema = Schema.Struct({ pre: schema, post: schema });
export type Diff = typeof diffSchema.Type;
