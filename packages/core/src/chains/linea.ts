import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/**
 * Linea, a rollup that settles on Ethereum. The time between its blocks is the one measured: it
 * follows the traffic.
 *
 * `Transport.http()` asks `rpc.linea.build`, a public node.
 */
export const linea: Chain.Chain = Chain.make({
  id: 59_144,
  name: "Linea",
  nativeCurrency: { name: "Linea Ether", symbol: "ETH", decimals: 18 },
  rpc: { http: ["https://rpc.linea.build"] },
  explorers: [{ name: "Lineascan", url: "https://lineascan.build" }],
  blockTime: Duration.seconds(9),
  contracts: { multicall3: multicall3(42n) },
  sourceId: 1,
});
