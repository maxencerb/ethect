import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/**
 * Fluent, a rollup that settles on Ethereum.
 *
 * `Transport.http()` asks `rpc.fluent.xyz`, a public node.
 */
export const fluent: Chain.Chain = Chain.make({
  id: 25_363,
  name: "Fluent",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpc: { http: ["https://rpc.fluent.xyz"], webSocket: ["wss://rpc.fluent.xyz"] },
  explorers: [{ name: "Fluent Explorer", url: "https://fluentscan.xyz" }],
  blockTime: Duration.seconds(1),
  contracts: { multicall3: multicall3(754_598n) },
  sourceId: 1,
});
