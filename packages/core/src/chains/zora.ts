import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/** Zora, an OP Stack chain that settles on Ethereum. */
export const zora: Chain.Chain = Chain.make({
  id: 7_777_777,
  name: "Zora",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpc: { http: ["https://rpc.zora.energy"] },
  explorers: [{ name: "Explorer", url: "https://explorer.zora.energy" }],
  blockTime: Duration.seconds(2),
  contracts: { multicall3: multicall3(5882n) },
  sourceId: 1,
});
