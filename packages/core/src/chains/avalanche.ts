import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/** Avalanche, its C-Chain. */
export const avalanche: Chain.Chain = Chain.make({
  id: 43_114,
  name: "Avalanche",
  nativeCurrency: { name: "Avalanche", symbol: "AVAX", decimals: 18 },
  rpc: { http: ["https://api.avax.network/ext/bc/C/rpc"] },
  explorers: [{ name: "SnowScan", url: "https://snowscan.xyz" }],
  blockTime: Duration.seconds(1),
  contracts: { multicall3: multicall3(11_907_934n) },
});
