import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { ensUniversalResolver, multicall3 } from "./deployments.ts";

/**
 * Sepolia, the testnet of Ethereum.
 *
 * Given no transport, it is read at a public node: `11155111.rpc.thirdweb.com`.
 */
export const sepolia: Chain.Chain = Chain.make({
  id: 11_155_111,
  name: "Sepolia",
  nativeCurrency: { name: "Sepolia Ether", symbol: "ETH", decimals: 18 },
  rpc: { http: ["https://11155111.rpc.thirdweb.com"] },
  explorers: [{ name: "Etherscan", url: "https://sepolia.etherscan.io" }],
  blockTime: Duration.seconds(12),
  contracts: {
    multicall3: multicall3(751_532n),
    ensUniversalResolver: ensUniversalResolver(8_928_790n),
  },
  testnet: true,
});
