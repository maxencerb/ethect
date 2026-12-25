/**
 * Sub-accounts: smart accounts owned by a wallet's main account, for
 * `wallet_addSubAccount` (ERC-7895, a draft).
 */
import { Schema } from "effect";
import * as Address from "../../../primitives/Address.ts";
import * as Hex from "../../../primitives/Hex.ts";
import * as Quantity from "../../../primitives/Quantity.ts";
import { optional } from "../../../internal/schema.ts";

const keyFields = {
  publicKey: Hex.schema,
  type: Schema.Literals(["address", "p256", "webcrypto-p256", "webauthn-p256"]),
};
/** The type of {@link keySchema}, under a name: what is built on it stays short. */
export interface keySchema extends Schema.Struct<typeof keyFields> {
  readonly Type: Key;
}

/** A key that signs for a sub-account, of a `type` that says what `publicKey` holds. */
export const keySchema: keySchema = Schema.Struct(keyFields);
/** A key that signs for a sub-account, of a `type` that says what `publicKey` holds. */
export interface Key extends Schema.Struct.Type<typeof keyFields> {}

/**
 * The account to add: one for the wallet to `create`, with the app's `keys` as
 * signers if it gives any; one already `deployed`; or one `undeployed`, that
 * the wallet can deploy with `factory` and `factoryData`.
 */
export const payloadSchema = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("create"),
    keys: optional(Schema.Array(keySchema)),
  }),
  Schema.Struct({
    type: Schema.Literal("deployed"),
    address: Address.wireSchema,
    chainId: optional(Quantity.numberSchema),
  }),
  Schema.Struct({
    type: Schema.Literal("undeployed"),
    address: Address.wireSchema,
    chainId: optional(Quantity.numberSchema),
    factory: Address.wireSchema,
    factoryData: Hex.schema,
  }),
]);
/**
 * The account to add: one for the wallet to `create`, with the app's `keys` as signers if it gives
 * any; one already `deployed`; or one `undeployed`, that the wallet can deploy with `factory` and
 * `factoryData`.
 */
export type Payload = typeof payloadSchema.Type;

const fields = {
  address: Address.wireSchema,
  factory: optional(Address.wireSchema),
  factoryData: optional(Hex.schema),
};
/** The type of {@link schema}, under a name: what is built on it stays short. */
export interface schema extends Schema.Struct<typeof fields> {
  readonly Type: SubAccount;
}

/** A sub-account the wallet tracks, with how to deploy it where the wallet knows. */
export const schema: schema = Schema.Struct(fields);
/** A sub-account the wallet tracks, with how to deploy it where the wallet knows. */
export interface SubAccount extends Schema.Struct.Type<typeof fields> {}
