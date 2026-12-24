import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/** Sonic. The time between its blocks is the one measured: it follows the traffic. */
export const sonic: Chain.Chain = Chain.make({
  id: 146,
  name: "Sonic",
  nativeCurrency: { name: "Sonic", symbol: "S", decimals: 18 },
  rpc: { http: ["https://rpc.soniclabs.com"] },
  explorers: [{ name: "SonicScan", url: "https://sonicscan.org" }],
  blockTime: Duration.seconds(2),
  contracts: { multicall3: multicall3(60n) },
});
