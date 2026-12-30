import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3, opStack } from "./deployments.ts";

/**
 * Soneium Minato, the testnet of Soneium. It settles on Sepolia. Multicall3 is there from its first
 * block.
 *
 * `Transport.http()` asks `rpc.minato.soneium.org`, a public node.
 */
export const soneiumMinato: Chain.OpStack = Chain.make({
  id: 1946,
  name: "Soneium Minato Testnet",
  nativeCurrency: { name: "Sepolia Ether", symbol: "ETH", decimals: 18 },
  rpc: {
    http: ["https://rpc.minato.soneium.org"],
    webSocket: ["wss://soneium-minato-rpc.publicnode.com"],
  },
  explorers: [{ name: "Blockscout", url: "https://soneium-minato.blockscout.com" }],
  blockTime: Duration.seconds(2),
  contracts: { multicall3: multicall3(0n) },
  testnet: true,
  sourceId: 11_155_111,
  opStack: opStack({
    portal: "0x65ea1489741a5d72ffdd8e6485b216bbdcc15af3",
    l1StandardBridge: "0x5f5a404a5edabcdd80db05e8e54a78c9ebf000c2",
  }),
});
