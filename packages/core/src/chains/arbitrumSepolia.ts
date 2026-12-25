import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/**
 * Arbitrum Sepolia, the testnet of Arbitrum One.
 *
 * Given no transport, it is read at a public node: `sepolia-rollup.arbitrum.io`.
 */
export const arbitrumSepolia: Chain.Chain = Chain.make({
  id: 421_614,
  name: "Arbitrum Sepolia",
  nativeCurrency: { name: "Arbitrum Sepolia Ether", symbol: "ETH", decimals: 18 },
  rpc: { http: ["https://sepolia-rollup.arbitrum.io/rpc"] },
  explorers: [{ name: "Arbiscan", url: "https://sepolia.arbiscan.io" }],
  blockTime: Duration.millis(250),
  contracts: { multicall3: multicall3(81_930n) },
  sourceId: 11_155_111,
  testnet: true,
});
