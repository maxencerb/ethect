/**
 * The contracts that are at one address on every chain that has them. No import that runs: what
 * describes a chain and what calls the contract both read it, and load in any order.
 */
import type * as Address from "../primitives/Address.ts";

export const MULTICALL3 = "0xca11bde05977b3631167028862be2a173976ca11" as Address.Address;

/** The Universal Resolver of ENS, on mainnet since block 23,085,558. */
export const ENS_UNIVERSAL_RESOLVER =
  "0xeeeeeeee14d718c2b47d9923deab1335e144eeee" as Address.Address;
