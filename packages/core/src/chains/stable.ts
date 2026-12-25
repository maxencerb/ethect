import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/**
 * Stable. Gas is paid in USDT0, which has 18 decimals there and 6 as an ERC-20. The first URL has
 * the state of the last minute, the second one of the last four days.
 *
 * Given no transport, it is read at a public node: `rpc.stable.xyz`.
 */
export const stable: Chain.Chain = Chain.make({
  id: 988,
  name: "Stable Mainnet",
  nativeCurrency: { name: "USDT0", symbol: "USDT0", decimals: 18 },
  rpc: {
    http: ["https://rpc.stable.xyz", "https://stable-evm-rpc.publicnode.com"],
    webSocket: ["wss://stable-evm-rpc.publicnode.com"],
  },
  explorers: [{ name: "Stablescan", url: "https://stablescan.xyz" }],
  blockTime: Duration.millis(700),
  contracts: { multicall3: multicall3(2_423_647n) },
});
