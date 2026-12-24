/** The contracts that are at one address on every chain that has them. */
import type { Deployment, OpStackContracts } from "../chain/Chain.ts";
import { ENS_UNIVERSAL_RESOLVER, MULTICALL3 } from "../internal/addresses.ts";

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
