import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3, opStack } from "./deployments.ts";

/**
 * Unichain Sepolia, the testnet of Unichain. It settles on Sepolia.
 *
 * `Transport.http()` asks `sepolia.unichain.org`, a public node.
 */
export const unichainSepolia: Chain.OpStack = Chain.make({
  id: 1301,
  name: "Unichain Sepolia",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpc: { http: ["https://sepolia.unichain.org"] },
  explorers: [{ name: "Uniscan", url: "https://sepolia.uniscan.xyz" }],
  blockTime: Duration.seconds(1),
  contracts: { multicall3: multicall3(0n) },
  testnet: true,
  sourceId: 11_155_111,
  opStack: opStack({
    portal: "0x0d83dab629f0e0f9d36c0cbc89b69a489f0751bd",
    l1StandardBridge: "0xea58fca6849d79ead1f26608855c2d6407d54ce2",
  }),
});
