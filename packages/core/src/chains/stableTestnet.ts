import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/**
 * Stable Testnet, the testnet of Stable. Gas is paid in USDT0, which has 18 decimals there and 6 as
 * an ERC-20. Its node has the state of the last 20 minutes. The WebSocket is not the one of
 * Stable, which refuses a page.
 *
 * `Transport.http()` asks `rpc.testnet.stable.xyz`, a public node.
 */
export const stableTestnet: Chain.Chain = Chain.make({
  id: 2201,
  name: "Stable Testnet",
  nativeCurrency: { name: "USDT0", symbol: "USDT0", decimals: 18 },
  rpc: {
    http: ["https://rpc.testnet.stable.xyz"],
    webSocket: ["wss://stable-testnet-evm-rpc.publicnode.com"],
  },
  explorers: [{ name: "Stablescan", url: "https://testnet.stablescan.xyz" }],
  blockTime: Duration.millis(700),
  contracts: { multicall3: multicall3(22_364_430n) },
  testnet: true,
});
