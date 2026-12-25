/**
 * Permissions for a session key or account to act for a user, as
 * `wallet_grantPermissions` exchanges them (ERC-7715).
 *
 * The ERC is a draft, since rewritten around another method
 * (`wallet_requestExecutionPermissions`). This is the earlier shape, the one
 * wallets serving `wallet_grantPermissions` speak. Only its envelope is typed:
 * what a permission, a policy or a signer holds is left open.
 */
import { Schema } from "effect";
import * as Address from "../../../primitives/Address.ts";
import { optional } from "../../../internal/schema.ts";

const permissionFields = {
  type: Schema.String,
  data: Schema.Unknown,
  policies: Schema.Array(Schema.Struct({ type: Schema.String, data: Schema.Unknown })),
  required: optional(Schema.Boolean),
};
/** The type of {@link permissionSchema}, under a name: what is built on it stays short. */
export interface permissionSchema extends Schema.Struct<typeof permissionFields> {
  readonly Type: Permission;
}

/** One permission, of a `type` that says what its `data` and the `data` of its policies hold. */
export const permissionSchema: permissionSchema = Schema.Struct(permissionFields);
/** One permission, of a `type` that says what its `data` and the `data` of its policies hold. */
export interface Permission extends Schema.Struct.Type<typeof permissionFields> {}

const payloadFields = {
  expiry: Schema.Number,
  permissions: Schema.Array(permissionSchema),
  signer: optional(Schema.Struct({ type: Schema.String, data: optional(Schema.Unknown) })),
};
/** The type of {@link payloadSchema}, under a name: what is built on it stays short. */
export interface payloadSchema extends Schema.Struct<typeof payloadFields> {
  readonly Type: Payload;
}

/**
 * What to grant: `permissions`, each narrowed by its policies, until `expiry`
 * (a Unix timestamp in seconds), to `signer`: a `key`, several `keys`, an
 * `account`, or the `wallet` itself.
 */
export const payloadSchema: payloadSchema = Schema.Struct(payloadFields);
/**
 * What to grant: `permissions`, each narrowed by its policies, until `expiry` (a Unix timestamp in
 * seconds), to `signer`: a `key`, several `keys`, an `account`, or the `wallet` itself.
 */
export interface Payload extends Schema.Struct.Type<typeof payloadFields> {}

const fields = {
  expiry: Schema.Number,
  grantedPermissions: Schema.Array(permissionSchema),
  permissionsContext: Schema.String,
  factory: optional(Address.wireSchema),
  factoryData: optional(Schema.String),
  signerData: optional(
    Schema.Struct({
      userOpBuilder: optional(Address.wireSchema),
      submitToAddress: optional(Address.wireSchema),
    }),
  ),
};
/** The type of {@link schema}, under a name: what is built on it stays short. */
export interface schema extends Schema.Struct<typeof fields> {
  readonly Type: PermissionGrant;
}

/**
 * What the wallet granted, which may be less than asked. `permissionsContext`
 * identifies the grant when using it; `factory` and `factoryData` deploy the
 * account that holds it, if it is not deployed yet.
 */
export const schema: schema = Schema.Struct(fields);
/** What the wallet granted, which may be less than asked. */
export interface PermissionGrant extends Schema.Struct.Type<typeof fields> {}
