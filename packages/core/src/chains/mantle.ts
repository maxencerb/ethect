import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/**
 * Mantle, a rollup that settles on Ethereum. Gas is paid in MNT. The WebSocket is not the one of
 * Mantle, which refuses `eth_blockNumber`.
 *
 * Given no transport, it is read at a public node: `rpc.mantle.xyz`.
 */
export const mantle: Chain.Chain = Chain.make({
  id: 5000,
  name: "Mantle",
  nativeCurrency: { name: "Mantle", symbol: "MNT", decimals: 18 },
  rpc: { http: ["https://rpc.mantle.xyz"], webSocket: ["wss://mantle-rpc.publicnode.com"] },
  explorers: [{ name: "Mantlescan", url: "https://mantlescan.xyz" }],
  blockTime: Duration.seconds(2),
  contracts: { multicall3: multicall3(304_717n) },
  sourceId: 1,
});
