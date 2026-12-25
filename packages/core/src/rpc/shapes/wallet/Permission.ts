/** Wallet permissions (EIP-2255): the methods a user lets an app call. */
import { Schema } from "effect";
import { optional } from "../../../internal/schema.ts";

/** A restriction on a permitted method. What `value` holds depends on `type`. */
export const caveatSchema = Schema.Struct({ type: Schema.String, value: Schema.Unknown });
/** A restriction on a permitted method. */
export type Caveat = typeof caveatSchema.Type;

const fields = {
  parentCapability: Schema.String,
  invoker: optional(Schema.String),
  caveats: optional(Schema.Array(caveatSchema)),
  id: optional(Schema.String),
  date: optional(Schema.Number),
};
/** The type of {@link schema}, under a name: what is built on it stays short. */
export interface schema extends Schema.Struct<typeof fields> {
  readonly Type: Permission;
}

/**
 * A permission to call `parentCapability`, a method such as `eth_accounts`.
 * The rest is what the wallet chooses to tell: MetaMask sends it all, with the
 * permitted accounts in a `restrictReturnedAccounts` caveat; Rabby only names
 * the method.
 */
export const schema: schema = Schema.Struct(fields);
/** A permission to call `parentCapability`, a method such as `eth_accounts`. */
export interface Permission extends Schema.Struct.Type<typeof fields> {}

/** The permissions to ask for or to revoke: by method, the caveats wanted on it. */
export const requestSchema = Schema.Record(
  Schema.String,
  Schema.Record(Schema.String, Schema.Unknown),
);
/** The permissions to ask for or to revoke: by method, the caveats wanted on it. */
export type Request = typeof requestSchema.Type;
