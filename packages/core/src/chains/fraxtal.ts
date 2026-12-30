import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/**
 * Fraxtal, a rollup that settles on Ethereum. Gas is paid in FRAX, so it is no `Chain.OpStack`:
 * `Deposit` and `Withdrawal` are for a chain that pays in ether. Multicall3 is there from its first
 * block.
 *
 * `Transport.http()` asks `rpc.frax.com`, a public node.
 */
export const fraxtal: Chain.Chain = Chain.make({
  id: 252,
  name: "Fraxtal",
  nativeCurrency: { name: "Frax", symbol: "FRAX", decimals: 18 },
  rpc: { http: ["https://rpc.frax.com"], webSocket: ["wss://fraxtal-rpc.publicnode.com"] },
  explorers: [{ name: "Fraxscan", url: "https://fraxscan.com" }],
  blockTime: Duration.seconds(2),
  contracts: { multicall3: multicall3(0n) },
  sourceId: 1,
});
