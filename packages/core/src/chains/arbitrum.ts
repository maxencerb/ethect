import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/**
 * Arbitrum One.
 *
 * Given no transport, it is read at a public node: `arb1.arbitrum.io`.
 */
export const arbitrum: Chain.Chain = Chain.make({
  id: 42_161,
  name: "Arbitrum One",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpc: { http: ["https://arb1.arbitrum.io/rpc"] },
  explorers: [{ name: "Arbiscan", url: "https://arbiscan.io" }],
  blockTime: Duration.millis(250),
  contracts: { multicall3: multicall3(7_654_707n) },
  sourceId: 1,
});
