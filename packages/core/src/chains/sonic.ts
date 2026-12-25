import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/**
 * Sonic. Its pace follows the traffic: the block time is the mean of a month.
 *
 * `Transport.http()` asks `rpc.soniclabs.com`, a public node.
 */
export const sonic: Chain.Chain = Chain.make({
  id: 146,
  name: "Sonic",
  nativeCurrency: { name: "Sonic", symbol: "S", decimals: 18 },
  rpc: { http: ["https://rpc.soniclabs.com"] },
  explorers: [{ name: "SonicScan", url: "https://sonicscan.org" }],
  blockTime: Duration.millis(1700),
  contracts: { multicall3: multicall3(60n) },
});
