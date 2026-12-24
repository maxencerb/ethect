import { Address, Amount } from "@ethect/core";

// The tokens this wallet knows by their address. A contract can say of itself that it is USDC: what
// is not in this list is never called by the name it gives itself in the title of a question.
const known: Readonly<Record<string, readonly [symbol: string, decimals: number]>> = {
  // Ethereum
  [Address.makeUnsafe("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48")]: ["USDC", 6],
  [Address.makeUnsafe("0xdAC17F958D2ee523a2206206994597C13D831ec7")]: ["USDT", 6],
  [Address.makeUnsafe("0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2")]: ["WETH", 18],
  // Base
  [Address.makeUnsafe("0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913")]: ["USDC", 6],
  [Address.makeUnsafe("0x4200000000000000000000000000000000000006")]: ["WETH", 18],
};

export const isKnown = (token: Address.Address) => token in known;

/** What a token is called: the name this wallet gives it, and none for one it does not know. */
export const nameOf = (token: Address.Address) => known[token]?.[0] ?? "a token nobody here knows";

/** An amount of a token: `20 USDC`. The decimals of one that is not known cannot be trusted. */
export const amountOf = (units: bigint, token: Address.Address) => {
  const [symbol, decimals] = known[token] ?? [];
  return symbol === undefined
    ? "an amount of a token nobody here knows"
    : `${Amount.format(units, decimals!)} ${symbol}`;
};

/** An allowance this large has no end: the largest `uint96`, `uint160` or `uint256`, or near it. */
export const isUnlimited = (units: bigint) => units >= 2n ** 95n;
