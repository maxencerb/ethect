/** A chain as an app describes it to a wallet, for `wallet_addEthereumChain` (EIP-3085). */
import { Schema } from "effect";
import * as Quantity from "../../../primitives/Quantity.ts";
import { optional } from "../../../internal/schema.ts";

const Urls = Schema.Array(Schema.String);

/**
 * The chain to add. The EIP only requires `chainId`, but a wallet that does
 * not know the chain rejects it without a name, a currency and RPC URLs.
 */
export const schema = Schema.Struct({
  chainId: Quantity.numberSchema,
  chainName: optional(Schema.String),
  nativeCurrency: optional(
    Schema.Struct({ name: Schema.String, symbol: Schema.String, decimals: Schema.Number }),
  ),
  rpcUrls: optional(Urls),
  blockExplorerUrls: optional(Urls),
  iconUrls: optional(Urls),
});
export type WalletChain = typeof schema.Type;
