import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3, opStack } from "./deployments.ts";

/**
 * Ink Sepolia, the testnet of Ink. It settles on Sepolia. Multicall3 is there from its first block.
 *
 * `Transport.http()` asks `rpc-gel-sepolia.inkonchain.com`, a public node.
 */
export const inkSepolia: Chain.OpStack = Chain.make({
  id: 763_373,
  name: "Ink Sepolia",
  nativeCurrency: { name: "Sepolia Ether", symbol: "ETH", decimals: 18 },
  rpc: {
    http: ["https://rpc-gel-sepolia.inkonchain.com", "https://rpc-qnd-sepolia.inkonchain.com"],
    webSocket: ["wss://rpc-qnd-sepolia.inkonchain.com"],
  },
  explorers: [{ name: "Blockscout", url: "https://explorer-sepolia.inkonchain.com" }],
  blockTime: Duration.seconds(1),
  contracts: { multicall3: multicall3(0n) },
  testnet: true,
  sourceId: 11_155_111,
  opStack: opStack({
    portal: "0x5c1d29c6c9c8b0800692acc95d700bcb4966a1d7",
    l1StandardBridge: "0x33f60714bbd74d62b66d79213c348614de51901c",
  }),
});
