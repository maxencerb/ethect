import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/**
 * Morph, a rollup that settles on Ethereum.
 *
 * `Transport.http()` asks `rpc.morph.network`, a public node.
 */
export const morph: Chain.Chain = Chain.make({
  id: 2818,
  name: "Morph",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpc: { http: ["https://rpc.morph.network"], webSocket: ["wss://rpc.morph.network"] },
  explorers: [{ name: "Morph Explorer", url: "https://explorer.morph.network" }],
  blockTime: Duration.millis(1700),
  contracts: { multicall3: multicall3(3_654_913n) },
  sourceId: 1,
});
