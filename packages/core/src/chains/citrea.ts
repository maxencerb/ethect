import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";

/**
 * Citrea, a rollup that settles on Bitcoin. Gas is paid in cBTC. It has no Multicall3: reads are
 * merged with its code placed for each call.
 *
 * `Transport.http()` asks `rpc.mainnet.citrea.xyz`, a public node.
 */
export const citrea: Chain.Chain = Chain.make({
  id: 4114,
  name: "Citrea Mainnet",
  nativeCurrency: { name: "Citrea Bitcoin", symbol: "cBTC", decimals: 18 },
  rpc: { http: ["https://rpc.mainnet.citrea.xyz"] },
  explorers: [{ name: "Citrea Explorer", url: "https://explorer.mainnet.citrea.xyz" }],
  blockTime: Duration.seconds(2),
});
