import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/** Base Sepolia, the testnet of Base. It settles on Sepolia. */
export const baseSepolia: Chain.Chain = Chain.make({
  id: 84_532,
  name: "Base Sepolia",
  nativeCurrency: { name: "Sepolia Ether", symbol: "ETH", decimals: 18 },
  rpc: { http: ["https://sepolia.base.org"] },
  explorers: [{ name: "Basescan", url: "https://sepolia.basescan.org" }],
  blockTime: Duration.millis(200),
  contracts: { multicall3: multicall3(1_059_647n) },
  testnet: true,
  sourceId: 11_155_111,
});
