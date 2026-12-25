import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/**
 * BNB Smart Chain. BNB Chain's own nodes refuse `eth_getLogs`, so the first URL is another one,
 * which keeps about 75 minutes, and theirs the second.
 *
 * `Transport.http()` asks `bsc-rpc.publicnode.com`, a public node.
 */
export const bsc: Chain.Chain = Chain.make({
  id: 56,
  name: "BNB Smart Chain",
  nativeCurrency: { name: "BNB", symbol: "BNB", decimals: 18 },
  rpc: {
    http: ["https://bsc-rpc.publicnode.com", "https://bsc-dataseed.bnbchain.org"],
    webSocket: ["wss://bsc-rpc.publicnode.com"],
  },
  explorers: [{ name: "BscScan", url: "https://bscscan.com" }],
  blockTime: Duration.millis(450),
  contracts: { multicall3: multicall3(15_921_452n) },
});
