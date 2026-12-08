import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/** Base, an OP Stack chain that settles on Ethereum. */
export const base: Chain.Chain = Chain.make({
  id: 8453,
  name: "Base",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpc: { http: ["https://mainnet.base.org"] },
  explorers: [{ name: "Basescan", url: "https://basescan.org" }],
  blockTime: Duration.millis(200),
  contracts: { multicall3: multicall3(5022n) },
  sourceId: 1,
});
