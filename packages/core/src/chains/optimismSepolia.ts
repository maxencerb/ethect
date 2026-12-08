import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/** OP Sepolia, the testnet of OP Mainnet. It settles on Sepolia. */
export const optimismSepolia: Chain.Chain = Chain.make({
  id: 11_155_420,
  name: "OP Sepolia",
  nativeCurrency: { name: "Sepolia Ether", symbol: "ETH", decimals: 18 },
  rpc: { http: ["https://sepolia.optimism.io"] },
  explorers: [{ name: "Blockscout", url: "https://optimism-sepolia.blockscout.com" }],
  blockTime: Duration.seconds(2),
  contracts: { multicall3: multicall3(1_620_204n) },
  testnet: true,
  sourceId: 11_155_111,
});
