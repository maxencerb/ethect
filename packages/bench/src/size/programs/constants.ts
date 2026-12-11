/**
 * What the programs work on, as plain text: the same values for every library, and nothing
 * imported, so that this file weighs the same in each bundle.
 */
export const URL = "https://ethereum-rpc.publicnode.com";
export const WSS = "wss://ethereum-rpc.publicnode.com";

/** vitalik.eth */
export const ACCOUNT = "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045";
export const ACCOUNT_LOWER = "0xd8da6bf26964af9d7eed9e03e53415d37aa96045";
export const TO = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
/** The first key of anvil: public, worthless. */
export const KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";

export const USDC = "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48";
/** Ten tokens of mainnet. */
export const TOKENS = [
  "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
  "0xdAC17F958D2ee523a2206206994597C13D831ec7",
  "0x6B175474E89094C44Da98b954EedeAC495271d0F",
  "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2",
  "0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599",
  "0x514910771AF9Ca656af840dff83E8264EcF986CA",
  "0x1f9840a85d5aF5bf1D1762F925BDADdC4201F984",
  "0x7Fc66500c84A76Ad7e9c93437bFc5Ac33E2DDaE9",
  "0x9f8F72aA9304c8B593d555F12eF6589cC3A579A2",
  "0x5A98FcBEA516Cf06857215779Fd812CA3beF1B32",
] as const;

/** What `balanceOf` answers: 1,000,000 as 32 bytes. */
export const RESULT = "0x00000000000000000000000000000000000000000000000000000000000f4240";

export const MESSAGE = "I agree to the terms";

/** An EIP-2612 permit of USDC. */
export const PERMIT = {
  domain: {
    name: "USD Coin",
    version: "2",
    chainId: 1,
    verifyingContract: "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48",
  },
  types: {
    Permit: [
      { name: "owner", type: "address" },
      { name: "spender", type: "address" },
      { name: "value", type: "uint256" },
      { name: "nonce", type: "uint256" },
      { name: "deadline", type: "uint256" },
    ],
  },
  primaryType: "Permit",
  message: {
    owner: "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266",
    spender: "0x70997970c51812dc3a010c7d01b50e0d17dc79c8",
    value: 1_000_000n,
    nonce: 0n,
    deadline: 1_900_000_000n,
  },
} as const;
