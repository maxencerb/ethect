import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/**
 * Celo Sepolia, the testnet of Celo. It settles on Sepolia. Multicall3 is there from its first
 * block. The first URL has all the past, and refuses `eth_simulateV1`: several calls of a private key
 * need the second one, Celo's own, which has the state of the last three hours.
 *
 * Given no transport, it is read at a public node: `celo-sepolia.gateway.tenderly.co`.
 */
export const celoSepolia: Chain.Chain = Chain.make({
  id: 11_142_220,
  name: "Celo Sepolia",
  nativeCurrency: { name: "CELO", symbol: "CELO", decimals: 18 },
  rpc: {
    http: [
      "https://celo-sepolia.gateway.tenderly.co",
      "https://forno.celo-sepolia.celo-testnet.org",
    ],
  },
  explorers: [{ name: "Blockscout", url: "https://celo-sepolia.blockscout.com" }],
  blockTime: Duration.seconds(1),
  contracts: { multicall3: multicall3(0n) },
  testnet: true,
  sourceId: 11_155_111,
});
