/** The contracts that are at one address on every chain that has them. */
import type * as Address from "../primitives/Address.ts";
import type { Deployment, OpStackContracts } from "../chain/Chain.ts";

const MULTICALL3 = "0xca11bde05977b3631167028862be2a173976ca11" as Address.Address;
const ENS_UNIVERSAL_RESOLVER = "0xeeeeeeee14d718c2b47d9923deab1335e144eeee" as Address.Address;

/** Multicall3, deployed in the block given. */
export const multicall3 = (blockCreated: bigint): Deployment => ({
  address: MULTICALL3,
  blockCreated,
});

/** The ENS universal resolver, deployed in the block given. */
export const ensUniversalResolver = (blockCreated: bigint): Deployment => ({
  address: ENS_UNIVERSAL_RESOLVER,
  blockCreated,
});

/** The contracts of an OP Stack chain on the chain it settles on, each address in lowercase. */
export const opStack = (contracts: {
  readonly [Name in keyof OpStackContracts]: Lowercase<`0x${string}`>;
}): OpStackContracts => contracts as OpStackContracts;
