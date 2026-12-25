import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/**
 * Scroll, a rollup that settles on Ethereum.
 *
 * Given no transport, it is read at a public node: `rpc.scroll.io`.
 */
export const scroll: Chain.Chain = Chain.make({
  id: 534_352,
  name: "Scroll",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpc: { http: ["https://rpc.scroll.io"] },
  explorers: [{ name: "Scrollscan", url: "https://scrollscan.com" }],
  blockTime: Duration.seconds(2),
  contracts: { multicall3: multicall3(14n) },
  sourceId: 1,
});
