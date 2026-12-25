import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/**
 * Plasma. Multicall3 is there from its first block.
 *
 * `Transport.http()` asks `rpc.plasma.to`, a public node.
 */
export const plasma: Chain.Chain = Chain.make({
  id: 9745,
  name: "Plasma",
  nativeCurrency: { name: "Plasma", symbol: "XPL", decimals: 18 },
  rpc: { http: ["https://rpc.plasma.to"] },
  explorers: [{ name: "PlasmaScan", url: "https://plasmascan.to" }],
  blockTime: Duration.seconds(1),
  contracts: { multicall3: multicall3(0n) },
});
