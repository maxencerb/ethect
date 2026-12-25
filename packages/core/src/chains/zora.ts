import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3, opStack } from "./deployments.ts";

/**
 * Zora, an OP Stack chain that settles on Ethereum.
 *
 * Given no transport, it is read at a public node: `rpc.zora.energy`.
 */
export const zora: Chain.OpStack = Chain.make({
  id: 7_777_777,
  name: "Zora",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpc: { http: ["https://rpc.zora.energy"] },
  explorers: [{ name: "Explorer", url: "https://explorer.zora.energy" }],
  blockTime: Duration.seconds(2),
  contracts: { multicall3: multicall3(5882n) },
  sourceId: 1,
  opStack: opStack({
    portal: "0x1a0ad011913a150f69f6a19df447a0cfd9551054",
    l1StandardBridge: "0x3e2ea9b92b7e48a52296fd261dc26fd995284631",
  }),
});
