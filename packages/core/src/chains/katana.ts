import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/**
 * Katana, a rollup that settles on Ethereum. Multicall3 is there from its first block.
 *
 * Given no transport, it is read at a public node: `rpc.katana.network`.
 */
export const katana: Chain.Chain = Chain.make({
  id: 747_474,
  name: "Katana",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpc: { http: ["https://rpc.katana.network"] },
  explorers: [{ name: "KatanaScan", url: "https://katanascan.com" }],
  blockTime: Duration.seconds(1),
  contracts: { multicall3: multicall3(0n) },
  sourceId: 1,
});
