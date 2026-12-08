import { Chain } from "../../src/index.ts";
import { address } from "../../src/call/batching/multicall3.ts";

/** A chain for a test, from its id and what the test says of it. It has no public URL. */
export const chain = (id: number, fields: Partial<Chain.Fields> = {}): Chain.Chain =>
  Chain.make({
    id,
    name: `Chain ${id}`,
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    rpc: { http: [] },
    ...fields,
  });

/** What a chain says of a Multicall3 deployed in `blockCreated`, at its usual address. */
export const multicall3 = (blockCreated: bigint): NonNullable<Chain.Fields["contracts"]> => ({
  multicall3: { address, blockCreated },
});
