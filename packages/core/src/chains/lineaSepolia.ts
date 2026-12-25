import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/**
 * Linea Sepolia, the testnet of Linea. It settles on Sepolia. The time between its blocks is the
 * one measured.
 *
 * Given no transport, it is read at a public node: `rpc.sepolia.linea.build`.
 */
export const lineaSepolia: Chain.Chain = Chain.make({
  id: 59_141,
  name: "Linea Sepolia",
  nativeCurrency: { name: "Linea Ether", symbol: "ETH", decimals: 18 },
  rpc: { http: ["https://rpc.sepolia.linea.build"] },
  explorers: [{ name: "Lineascan", url: "https://sepolia.lineascan.build" }],
  blockTime: Duration.seconds(4),
  contracts: { multicall3: multicall3(227_427n) },
  testnet: true,
  sourceId: 11_155_111,
});
