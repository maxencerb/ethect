import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/**
 * Celo Sepolia, the testnet of Celo. It settles on Sepolia. Multicall3 is there from its first
 * block.
 */
export const celoSepolia: Chain.Chain = Chain.make({
  id: 11_142_220,
  name: "Celo Sepolia",
  nativeCurrency: { name: "CELO", symbol: "CELO", decimals: 18 },
  rpc: { http: ["https://forno.celo-sepolia.celo-testnet.org"] },
  explorers: [{ name: "Blockscout", url: "https://celo-sepolia.blockscout.com" }],
  blockTime: Duration.seconds(1),
  contracts: { multicall3: multicall3(0n) },
  testnet: true,
  sourceId: 11_155_111,
});
