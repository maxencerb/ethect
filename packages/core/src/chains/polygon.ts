import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/**
 * Polygon PoS.
 *
 * Given no transport, it is read at a public node: `polygon.drpc.org`.
 */
export const polygon: Chain.Chain = Chain.make({
  id: 137,
  name: "Polygon",
  nativeCurrency: { name: "POL", symbol: "POL", decimals: 18 },
  rpc: { http: ["https://polygon.drpc.org"] },
  explorers: [{ name: "PolygonScan", url: "https://polygonscan.com" }],
  blockTime: Duration.millis(1500),
  contracts: { multicall3: multicall3(25_770_160n) },
});
