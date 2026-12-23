import { Schema } from "effect";
import { Address } from "@ethect/core";

/** What the page shows of a token, and what it needs to count it. */
export const Token = Schema.Struct({
  address: Address.schema,
  symbol: Schema.String,
  decimals: Schema.Number,
  /** Ether: swapped as the wrapped token at `address`, wrapped and unwrapped on the way. */
  native: Schema.optionalKey(Schema.Boolean),
});
export type Token = typeof Token.Type;

/** The contracts a swap goes through, and the tokens the page offers first. */
export const Deployment = Schema.Struct({
  weth: Address.schema,
  permit2: Address.schema,
  quoter: Address.schema,
  router: Address.schema,
  tokens: Schema.Array(Token),
});
export type Deployment = typeof Deployment.Type;

const WETH = Address.makeUnsafe("0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2");

/** Uniswap on Ethereum. */
export const uniswap: Deployment = {
  weth: WETH,
  permit2: Address.makeUnsafe("0x000000000022D473030F116dDEE9F6B43aC78BA3"),
  quoter: Address.makeUnsafe("0x61fFE014bA17989E743c5F6cB21bF9697530B21e"),
  router: Address.makeUnsafe("0x66a9893cC07D91D95644AEDD05D03f95e1dBA8Af"),
  tokens: [
    { symbol: "ETH", decimals: 18, address: WETH, native: true },
    { symbol: "WETH", decimals: 18, address: WETH },
    {
      symbol: "USDC",
      decimals: 6,
      address: Address.makeUnsafe("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48"),
    },
    {
      symbol: "USDT",
      decimals: 6,
      address: Address.makeUnsafe("0xdAC17F958D2ee523a2206206994597C13D831ec7"),
    },
  ],
};

/** What `vp run dev` tells the page of the chain it started. */
export const Local = Schema.fromJsonString(
  Schema.Struct({ url: Schema.String, deployment: Deployment }),
);
