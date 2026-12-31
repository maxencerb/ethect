/**
 * Permissions for another account to act for a user, as `wallet_requestExecutionPermissions` and
 * the methods beside it exchange them (ERC-7715, a draft).
 *
 * The ERC defines the envelope, and one rule: `expiry`. It names no list of permissions, so what
 * the `data` of one holds is left open: it is what the wallet that grants it says.
 */
import { Schema } from "effect";
import * as Address from "../../../primitives/Address.ts";
import * as Hex from "../../../primitives/Hex.ts";
import * as Quantity from "../../../primitives/Quantity.ts";
import { nullish, optional } from "../../../internal/schema.ts";

const Data = Schema.Record(Schema.String, Schema.Unknown);

const permissionFields = {
  type: Schema.String,
  isAdjustmentAllowed: Schema.Boolean,
  data: Data,
};
/** The type of {@link permissionSchema}, under a name: what is built on it stays short. */
export interface permissionSchema extends Schema.Struct<typeof permissionFields> {
  readonly Type: Permission;
}

/**
 * What the account may do, of a `type` that says what its `data` holds. With `isAdjustmentAllowed`
 * the wallet may grant more, or less, than what is asked.
 */
export const permissionSchema: permissionSchema = Schema.Struct(permissionFields);
/** What the account may do, of a `type` that says what its `data` holds. */
export interface Permission extends Schema.Struct.Type<typeof permissionFields> {}

const ruleFields = { type: Schema.String, data: Data };
/** The type of {@link ruleSchema}, under a name: what is built on it stays short. */
export interface ruleSchema extends Schema.Struct<typeof ruleFields> {
  readonly Type: Rule;
}

/** What narrows a permission, of a `type` that says what its `data` holds. */
export const ruleSchema: ruleSchema = Schema.Struct(ruleFields);
/** What narrows a permission, of a `type` that says what its `data` holds. */
export interface Rule extends Schema.Struct.Type<typeof ruleFields> {}

const expiryFields = {
  type: Schema.Literal("expiry"),
  data: Schema.Struct({ timestamp: Schema.Number }),
};
/** The type of {@link expirySchema}, under a name: what is built on it stays short. */
export interface expirySchema extends Schema.Struct<typeof expiryFields> {
  readonly Type: Expiry;
}

/** The {@link Rule} that the ERC defines: no use of the permission from `timestamp`, in seconds. */
export const expirySchema: expirySchema = Schema.Struct(expiryFields);
/** The {@link Rule} that the ERC defines: no use of the permission from `timestamp`, in seconds. */
export interface Expiry extends Schema.Struct.Type<typeof expiryFields> {}

const requestFields = {
  chainId: Quantity.numberSchema,
  from: optional(Address.wireSchema),
  to: Address.wireSchema,
  permission: permissionSchema,
  rules: optional(Schema.Array(ruleSchema)),
};
/** The type of {@link requestSchema}, under a name: what is built on it stays short. */
export interface requestSchema extends Schema.Struct<typeof requestFields> {
  readonly Type: Request;
}

/**
 * A permission to ask for on a chain: `to` may act for `from`, within `rules`. With no `from`, the
 * user picks the account.
 */
export const requestSchema: requestSchema = Schema.Struct(requestFields);
/** A permission to ask for on a chain: `to` may act for `from`, within `rules`. */
export interface Request extends Schema.Struct.Type<typeof requestFields> {}

const fields = {
  ...requestFields,
  // MetaMask takes a `null` for no rule, and gives back what it was asked
  rules: nullish(Schema.Array(ruleSchema)),
  context: Hex.schema,
  dependencies: Schema.Array(
    Schema.Struct({ factory: Address.wireSchema, factoryData: Hex.schema }),
  ),
  delegationManager: Address.wireSchema,
};
/** The type of {@link schema}, under a name: what is built on it stays short. */
export interface schema extends Schema.Struct<typeof fields> {
  readonly Type: ExecutionPermission;
}

/**
 * A permission the user granted, which may be another one than was asked. `context` identifies it:
 * `to` gives it to the `delegationManager` to act (ERC-7710), and it is what a wallet takes back.
 * `dependencies` are the accounts to deploy first, each by calling its `factory` with
 * `factoryData`.
 */
export const schema: schema = Schema.Struct(fields);
/** A permission the user granted, which may be another one than was asked. */
export interface ExecutionPermission extends Schema.Struct.Type<typeof fields> {}

/** By type of permission, the chains a wallet grants it on and the types of rule it takes. */
export const supportedSchema = Schema.Record(
  Schema.String,
  Schema.Struct({
    chainIds: Schema.Array(Quantity.numberSchema),
    ruleTypes: Schema.Array(Schema.String),
  }),
);
/** By type of permission, the chains a wallet grants it on and the types of rule it takes. */
export type Supported = typeof supportedSchema.Type;
