import { Address } from "@ethect/core";

// The contracts of the devnet are at the addresses of the real ones on mainnet. So an app has one
// set of addresses, and runs unchanged on the devnet, on a fork and on mainnet.

export const WETH = Address.makeUnsafe("0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2");
export const USDC = Address.makeUnsafe("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");
export const USDT = Address.makeUnsafe("0xdAC17F958D2ee523a2206206994597C13D831ec7");

export const MORPHO = Address.makeUnsafe("0xBBBBBbbBBb9cC5e90e3b3Af64bdAF62C37EEFFCb");
/** The interest rate model of the markets of Morpho. */
export const IRM = Address.makeUnsafe("0x870aC11D48B15DB9a138Cf899d20F13F79Ba00BC");

/** The Universal Resolver of ENS. */
export const ENS_RESOLVER = Address.makeUnsafe("0xeeeeeeee14d718c2b47d9923deab1335e144eeee");

export const STEAKHOUSE_USDC = Address.makeUnsafe("0xBEEF01735c132Ada46AA9aA4c54623cAA92A64CB");
export const GAUNTLET_USDC = Address.makeUnsafe("0xdd0f28e19C1780eb6396170735D45153D261490d");
export const STEAKHOUSE_USDT = Address.makeUnsafe("0xbEef047a543E45807105E51A8BBEFCc5950fcfBa");
