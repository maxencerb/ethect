/** Wallet permissions (EIP-2255): the methods a user lets an app call. */
import { Schema } from "effect";
import { optional } from "../../../internal/schema.ts";

/** A restriction on a permitted method. What `value` holds depends on `type`. */
export const caveatSchema = Schema.Struct({ type: Schema.String, value: Schema.Unknown });
export type Caveat = typeof caveatSchema.Type;

/**
 * A permission to call `parentCapability`, a method such as `eth_accounts`.
 * The rest is what the wallet chooses to tell: MetaMask sends it all, with the
 * permitted accounts in a `restrictReturnedAccounts` caveat; Rabby only names
 * the method.
 */
export const schema = Schema.Struct({
  parentCapability: Schema.String,
  invoker: optional(Schema.String),
  caveats: optional(Schema.Array(caveatSchema)),
  id: optional(Schema.String),
  date: optional(Schema.Number),
});
export type Permission = typeof schema.Type;

/** The permissions to ask for or to revoke: by method, the caveats wanted on it. */
export const requestSchema = Schema.Record(
  Schema.String,
  Schema.Record(Schema.String, Schema.Unknown),
);
export type Request = typeof requestSchema.Type;
