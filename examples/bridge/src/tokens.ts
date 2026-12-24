import { Address, Amount } from "@ethect/core";

/** Ether, or a token that the bridge of Base moves. */
export interface Token {
  /** Its name on Ethereum, and on the L2. */
  readonly symbol: string;
  readonly l2Symbol: string;
  readonly decimals: number;
  /** Its contract on each side. Ether has none. */
  readonly at?: { readonly ethereum: Address.Address; readonly l2: Address.Address };
}

export const ETH: Token = { symbol: "ETH", l2Symbol: "ETH", decimals: 18 };

export const TOKENS: ReadonlyArray<Token> = [
  ETH,
  {
    symbol: "cbETH",
    l2Symbol: "cbETH",
    decimals: 18,
    at: {
      ethereum: Address.makeUnsafe("0xBe9895146f7AF43049ca1c1AE358B0541Ea49704"),
      l2: Address.makeUnsafe("0x2Ae3F1Ec7F1F5012CFEab0185bfc7aa3cf0DEc22"),
    },
  },
  {
    // The bridge gives USDbC for USDC. The USDC of Base is another token, that Circle moves.
    symbol: "USDC",
    l2Symbol: "USDbC",
    decimals: 6,
    at: {
      ethereum: Address.makeUnsafe("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48"),
      l2: Address.makeUnsafe("0xd9aAEc86B65D86f6A7B5B1b0c42FFA531710b6CA"),
    },
  },
];

const local = new Intl.NumberFormat(undefined, {
  maximumFractionDigits: 18,
  roundingMode: "trunc",
});

/** Units as a person reads them, in their language: `1,234.5`. */
export const show = (units: bigint, decimals: number, digits = decimals): string => {
  const text = Amount.format(units, decimals, { digits });
  const least = `0.${"1".padStart(digits, "0")}`;
  return units > 0n && Number(text) === 0
    ? `<${local.format(least as `${number}`)}`
    : local.format(text as `${number}`);
};

/** An amount of ether for a fee: four digits that count are enough. */
export const showFee = (wei: bigint) => `${show(wei, 18, 6)} ETH`;
