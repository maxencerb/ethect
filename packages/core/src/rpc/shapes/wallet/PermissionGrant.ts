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

/** One permission, of a `type` that says what its `data` and the `data` of its policies hold. */
export const permissionSchema = Schema.Struct({
  type: Schema.String,
  data: Schema.Unknown,
  policies: Schema.Array(Schema.Struct({ type: Schema.String, data: Schema.Unknown })),
  required: optional(Schema.Boolean),
});
export type Permission = typeof permissionSchema.Type;

/**
 * What to grant: `permissions`, each narrowed by its policies, until `expiry`
 * (a Unix timestamp in seconds), to `signer`: a `key`, several `keys`, an
 * `account`, or the `wallet` itself.
 */
export const payloadSchema = Schema.Struct({
  expiry: Schema.Number,
  permissions: Schema.Array(permissionSchema),
  signer: optional(Schema.Struct({ type: Schema.String, data: optional(Schema.Unknown) })),
});
export type Payload = typeof payloadSchema.Type;

/**
 * What the wallet granted, which may be less than asked. `permissionsContext`
 * identifies the grant when using it; `factory` and `factoryData` deploy the
 * account that holds it, if it is not deployed yet.
 */
export const schema = Schema.Struct({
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
});
export type PermissionGrant = typeof schema.Type;
