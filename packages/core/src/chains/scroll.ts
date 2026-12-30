import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/**
 * Scroll, a rollup that settles on Ethereum.
 *
 * `Transport.http()` asks `rpc.scroll.io`, a public node.
 *
 * @deprecated Scroll becomes a private network in early January 2027, open to authorized
 * participants only: https://forum.scroll.io/t/1887. A later version takes this chain out.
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
