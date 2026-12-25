/** What the programs work on, as plain text: the same for every library, and nothing imported. */
export const URL = "https://node.example.com";
export const WSS = "wss://node.example.com";
/** The gas service of the smart accounts: a bundler and a paymaster. */
export const GAS = "https://gas.example.com";

export const ACCOUNT = "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045";
export const TO = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
export const SAFE = "0x5FbDB2315678afecb367f032d93F642f64180aa3";
export const USDC = "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48";
/** Uniswap's USDC/WETH pool. */
export const POOL = "0x88e6A0c2dDD26FEEb64F039a2c41296FcB3f5640";
/** The first key of anvil: public, worthless. */
export const KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";

export const MESSAGE = "Sign in to Example";
export const SIGNATURE =
  "0x8d532e72171f49ab25c4033b8b20a7b64566131ac0c7a534283dc786a4d8d99d3724bc048dc198c581f655d6bcb0922832a0666ae0321a1bdf82d6f75c66613f1b";

/** Twenty tokens of mainnet. */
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
  "0xae7ab96520DE3A18E5e111B5EaAb095312D7fE84",
  "0x7f39C581F595B53c5cb19bD0b3f8dA6c935E2Ca0",
  "0xD533a949740bb3306d119CC777fa900bA034cd52",
  "0xc00e94Cb662C3520282E6f5717214004A7f26888",
  "0x6B3595068778DD592e39A122f4f5a5cF09C90fE2",
  "0x111111111117dC0aa78b770fA6A738034120C302",
  "0x4d224452801ACEd8B2F0aebE155379bb5D594381",
  "0x6982508145454Ce325dDbE47a25d4ec3d2311933",
  "0xc944E90C64B2c07662A292be6244BDf05Cda44a7",
  "0x853d955aCEf822Db058eb8505911ED77F175b99e",
] as const;

/** The creation code of a contract whose constructor takes a name and a cap. */
export const BYTECODE = "0x6080604052348015600e575f5ffd5b50603e80601a5f395ff3fe";

/** What WalletConnect tells the wallet. */
export const APP = {
  name: "Example",
  description: "An example",
  url: "https://example.com",
  icons: ["https://example.com/icon.png"],
};

/** What a sign-in says, beside the account. */
export const LOGIN = {
  domain: "example.com",
  uri: "https://example.com",
  statement: "Sign in to Example.",
  nonce: "0123456789abcdef",
  chainId: 1,
};
