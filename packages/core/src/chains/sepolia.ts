import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { ensUniversalResolver, multicall3 } from "./deployments.ts";

/**
 * Sepolia, the testnet of Ethereum.
 *
 * `Transport.http()` asks `rpc.sepolia.ethpandaops.io`, a public node.
 */
export const sepolia: Chain.Chain = Chain.make({
  id: 11_155_111,
  name: "Sepolia",
  nativeCurrency: { name: "Sepolia Ether", symbol: "ETH", decimals: 18 },
  rpc: { http: ["https://rpc.sepolia.ethpandaops.io"] },
  explorers: [{ name: "Etherscan", url: "https://sepolia.etherscan.io" }],
  blockTime: Duration.seconds(12),
  contracts: {
    multicall3: multicall3(751_532n),
    ensUniversalResolver: ensUniversalResolver(8_928_790n),
  },
  testnet: true,
});
