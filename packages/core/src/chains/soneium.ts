import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/**
 * Soneium, an OP Stack chain that settles on Ethereum. Multicall3 is there from its first block.
 */
export const soneium: Chain.Chain = Chain.make({
  id: 1868,
  name: "Soneium",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpc: { http: ["https://rpc.soneium.org"] },
  explorers: [{ name: "Blockscout", url: "https://soneium.blockscout.com" }],
  blockTime: Duration.seconds(2),
  contracts: { multicall3: multicall3(0n) },
  sourceId: 1,
});
