/**
 * The assets a wallet holds for an account, as `wallet_getAssets` reports them
 * (ERC-7811, a draft). Asset types are open (`native`, `erc20`, `erc721`, …),
 * and so is the `metadata` each type carries.
 */
import { Schema } from "effect";
import * as Address from "../../../primitives/Address.ts";
import * as Quantity from "../../../primitives/Quantity.ts";
import { optional, record } from "../../../internal/schema.ts";

const AddressOrNative = Schema.Union([Schema.Literal("native"), Address.wireSchema]);

const filterFields = {
  account: Address.wireSchema,
  assetFilter: optional(
    record(
      Quantity.numberSchema,
      Schema.Array(Schema.Struct({ address: AddressOrNative, type: Schema.String })),
    ),
  ),
  assetTypeFilter: optional(Schema.Array(Schema.String)),
  chainFilter: optional(Schema.Array(Quantity.numberSchema)),
};
/** The type of {@link filterSchema}, under a name: what is built on it stays short. */
export interface filterSchema extends Schema.Struct<typeof filterFields> {
  readonly Type: Filter;
}

/**
 * Which of an account's assets to report: of some types, on some chains, or
 * the very assets named per chain in `assetFilter`, which makes the wallet
 * ignore the two other filters.
 */
export const filterSchema: filterSchema = Schema.Struct(filterFields);
/**
 * Which of an account's assets to report: of some types, on some chains, or the very assets named
 * per chain in `assetFilter`, which makes the wallet ignore the two other filters.
 */
export interface Filter extends Schema.Struct.Type<typeof filterFields> {}

const fields = {
  address: AddressOrNative,
  balance: Quantity.schema,
  type: Schema.String,
  metadata: optional(Schema.Unknown),
};
/** The type of {@link schema}, under a name: what is built on it stays short. */
export interface schema extends Schema.Struct<typeof fields> {
  readonly Type: WalletAsset;
}

/** An asset and the account's balance of it. */
export const schema: schema = Schema.Struct(fields);
/** An asset and the account's balance of it. */
export interface WalletAsset extends Schema.Struct.Type<typeof fields> {}

/** Assets by chain id. */
export const byChainSchema = record(Quantity.numberSchema, Schema.Array(schema));
/** Assets by chain id. */
export type ByChain = typeof byChainSchema.Type;
