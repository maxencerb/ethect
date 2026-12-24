import { Schema } from "effect";
import { Address } from "@ethect/core";
import { base, mainnet, optimism } from "@ethect/core/chains";

/** The chains the page can show. */
export const known = [mainnet, base, optimism];

/** A chain to read: its node, and the tokens to look for. */
export const ChainSettings = Schema.Struct({
  id: Schema.Number,
  url: Schema.String,
  tokens: Schema.Array(Address.schema),
});
export type ChainSettings = typeof ChainSettings.Type;

/** What the server is told, and tells nobody. The first chain is Ethereum: names are there. */
export const Settings = Schema.Struct({
  chains: Schema.Array(ChainSettings),
  /** Where prices are asked: `GET {prices}?tokens=1:ether,10:0x…`. No values without it. */
  prices: Schema.optionalKey(Schema.String),
});
export type Settings = typeof Settings.Type;

/** Public nodes, for a try. An app with visitors gives its own. */
export const defaults: Settings = {
  chains: [
    {
      id: mainnet.id,
      url: "https://ethereum-rpc.publicnode.com",
      tokens: [
        Address.makeUnsafe("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48"), // USDC
        Address.makeUnsafe("0xdAC17F958D2ee523a2206206994597C13D831ec7"), // USDT
        Address.makeUnsafe("0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2"), // WETH
        Address.makeUnsafe("0x6B175474E89094C44Da98b954EedeAC495271d0F"), // DAI
        Address.makeUnsafe("0x9f8F72aA9304c8B593d555F12eF6589cC3A579A2"), // MKR
      ],
    },
    {
      id: base.id,
      url: "https://base-rpc.publicnode.com",
      tokens: [
        Address.makeUnsafe("0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913"), // USDC
        Address.makeUnsafe("0x4200000000000000000000000000000000000006"), // WETH
      ],
    },
    {
      id: optimism.id,
      url: "https://optimism-rpc.publicnode.com",
      tokens: [
        Address.makeUnsafe("0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85"), // USDC
        Address.makeUnsafe("0x4200000000000000000000000000000000000006"), // WETH
        Address.makeUnsafe("0x4200000000000000000000000000000000000042"), // OP
      ],
    },
  ],
};
