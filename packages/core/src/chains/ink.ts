import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3, opStack } from "./deployments.ts";

/**
 * Ink, an OP Stack chain that settles on Ethereum. Multicall3 is there from its first block.
 *
 * Given no transport, it is read at a public node: `rpc-gel.inkonchain.com`.
 */
export const ink: Chain.OpStack = Chain.make({
  id: 57_073,
  name: "Ink",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpc: {
    http: ["https://rpc-gel.inkonchain.com", "https://rpc-qnd.inkonchain.com"],
    webSocket: ["wss://rpc-qnd.inkonchain.com"],
  },
  explorers: [{ name: "Blockscout", url: "https://explorer.inkonchain.com" }],
  blockTime: Duration.seconds(1),
  contracts: { multicall3: multicall3(0n) },
  sourceId: 1,
  opStack: opStack({
    portal: "0x5d66c1782664115999c47c9fa5cd031f495d3e4f",
    l1StandardBridge: "0x88ff1e5b602916615391f55854588efcbb7663f0",
  }),
});
