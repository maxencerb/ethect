import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/**
 * Cronos. The WebSocket is not one of Cronos, whose own does not open.
 *
 * `Transport.http()` asks `evm.cronos.com`, a public node.
 */
export const cronos: Chain.Chain = Chain.make({
  id: 25,
  name: "Cronos Mainnet",
  nativeCurrency: { name: "Cronos", symbol: "CRO", decimals: 18 },
  rpc: { http: ["https://evm.cronos.com"], webSocket: ["wss://cronos-evm-rpc.publicnode.com"] },
  explorers: [{ name: "Cronos Explorer", url: "https://explorer.cronos.com" }],
  blockTime: Duration.millis(500),
  contracts: { multicall3: multicall3(1_963_112n) },
});
