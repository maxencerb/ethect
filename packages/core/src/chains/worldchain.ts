import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/**
 * World Chain, an OP Stack chain that settles on Ethereum. Multicall3 is there from its first
 * block.
 */
export const worldchain: Chain.Chain = Chain.make({
  id: 480,
  name: "World Chain",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpc: { http: ["https://worldchain-mainnet.g.alchemy.com/public"] },
  explorers: [{ name: "Worldscan", url: "https://worldscan.org" }],
  blockTime: Duration.seconds(2),
  contracts: { multicall3: multicall3(0n) },
  sourceId: 1,
});
