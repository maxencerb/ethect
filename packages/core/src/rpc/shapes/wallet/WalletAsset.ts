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

/**
 * Which of an account's assets to report: of some types, on some chains, or
 * the very assets named per chain in `assetFilter`, which makes the wallet
 * ignore the two other filters.
 */
export const filterSchema = Schema.Struct({
  account: Address.wireSchema,
  assetFilter: optional(
    record(
      Quantity.numberSchema,
      Schema.Array(Schema.Struct({ address: AddressOrNative, type: Schema.String })),
    ),
  ),
  assetTypeFilter: optional(Schema.Array(Schema.String)),
  chainFilter: optional(Schema.Array(Quantity.numberSchema)),
});
export type Filter = typeof filterSchema.Type;

/** An asset and the account's balance of it. */
export const schema = Schema.Struct({
  address: AddressOrNative,
  balance: Quantity.schema,
  type: Schema.String,
  metadata: optional(Schema.Unknown),
});
export type WalletAsset = typeof schema.Type;

/** Assets by chain id. */
export const byChainSchema = record(Quantity.numberSchema, Schema.Array(schema));
export type ByChain = typeof byChainSchema.Type;
