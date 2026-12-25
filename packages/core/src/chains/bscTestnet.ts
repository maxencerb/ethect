import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/**
 * The testnet of BNB Smart Chain. The first URL has the state of the last 75 minutes, and BNB
 * Chain's own node, the second one, of the last few seconds.
 *
 * Given no transport, it is read at a public node: `bsc-testnet-rpc.publicnode.com`.
 */
export const bscTestnet: Chain.Chain = Chain.make({
  id: 97,
  name: "BNB Smart Chain Testnet",
  nativeCurrency: { name: "BNB", symbol: "tBNB", decimals: 18 },
  rpc: {
    http: ["https://bsc-testnet-rpc.publicnode.com", "https://bsc-prebsc-dataseed.bnbchain.org"],
    webSocket: ["wss://bsc-testnet-rpc.publicnode.com"],
  },
  explorers: [{ name: "BscScan", url: "https://testnet.bscscan.com" }],
  blockTime: Duration.millis(450),
  contracts: { multicall3: multicall3(17_422_483n) },
  testnet: true,
});
