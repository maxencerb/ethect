import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/**
 * Avalanche, its C-Chain. Its own node, the second URL, takes 100 blocks of logs in a request.
 * The first one takes 10,000, and has the state of the last two minutes.
 *
 * Given no transport, it is read at a public node: `avalanche-c-chain-rpc.publicnode.com`.
 */
export const avalanche: Chain.Chain = Chain.make({
  id: 43_114,
  name: "Avalanche",
  nativeCurrency: { name: "Avalanche", symbol: "AVAX", decimals: 18 },
  rpc: {
    http: ["https://avalanche-c-chain-rpc.publicnode.com", "https://api.avax.network/ext/bc/C/rpc"],
    webSocket: ["wss://avalanche-c-chain-rpc.publicnode.com"],
  },
  explorers: [{ name: "SnowScan", url: "https://snowscan.xyz" }],
  blockTime: Duration.seconds(1),
  contracts: { multicall3: multicall3(11_907_934n) },
});
