/** A chain as an app describes it to a wallet, for `wallet_addEthereumChain` (EIP-3085). */
import { Schema } from "effect";
import * as Quantity from "../../../primitives/Quantity.ts";
import { optional } from "../../../internal/schema.ts";

const Urls = Schema.Array(Schema.String);

const fields = {
  chainId: Quantity.numberSchema,
  chainName: optional(Schema.String),
  nativeCurrency: optional(
    Schema.Struct({ name: Schema.String, symbol: Schema.String, decimals: Schema.Number }),
  ),
  rpcUrls: optional(Urls),
  blockExplorerUrls: optional(Urls),
  iconUrls: optional(Urls),
};
/** The type of {@link schema}, under a name: what is built on it stays short. */
export interface schema extends Schema.Struct<typeof fields> {
  readonly Type: WalletChain;
}

/**
 * The chain to add. The EIP only requires `chainId`, but a wallet that does
 * not know the chain rejects it without a name, a currency and RPC URLs.
 */
export const schema: schema = Schema.Struct(fields);
/** The chain to add. */
export interface WalletChain extends Schema.Struct.Type<typeof fields> {}
