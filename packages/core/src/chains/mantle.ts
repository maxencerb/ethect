import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/** Mantle, a rollup that settles on Ethereum. Gas is paid in MNT. */
export const mantle: Chain.Chain = Chain.make({
  id: 5000,
  name: "Mantle",
  nativeCurrency: { name: "Mantle", symbol: "MNT", decimals: 18 },
  rpc: { http: ["https://rpc.mantle.xyz"], webSocket: ["wss://wss.mantle.xyz"] },
  explorers: [{ name: "Mantlescan", url: "https://mantlescan.xyz" }],
  blockTime: Duration.seconds(2),
  contracts: { multicall3: multicall3(304_717n) },
  sourceId: 1,
});
