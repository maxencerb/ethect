/** A token an app suggests a wallet track, for `wallet_watchAsset` (EIP-747). */
import { Schema } from "effect";
import * as Address from "../../../primitives/Address.ts";
import { optional } from "../../../internal/schema.ts";

// The EIP wants the address checksummed on the wire.
const Checksummed = Schema.flip(Address.checksumSchema).pipe(Schema.decodeTo(Address.wireSchema));

const fields = {
  type: Schema.String,
  options: Schema.Struct({
    address: Checksummed,
    // a JSON number in this EIP, not a quantity
    chainId: optional(Schema.Number),
    symbol: optional(Schema.String),
    decimals: optional(Schema.Number),
    image: optional(Schema.String),
    tokenId: optional(Schema.String),
  }),
};
/** The type of {@link schema}, under a name: what is built on it stays short. */
export interface schema extends Schema.Struct<typeof fields> {
  readonly Type: WatchAsset;
}

/**
 * The token to watch. `type` is the standard it implements (`ERC20`, `ERC721`,
 * `ERC1155`, …), which decides the options a wallet reads beyond `address`:
 * `symbol`, `decimals` and `image` for a fungible token, `tokenId` for an NFT.
 * `chainId` defaults to the wallet's current chain.
 */
export const schema: schema = Schema.Struct(fields);
/** The token to watch. */
export interface WatchAsset extends Schema.Struct.Type<typeof fields> {}
