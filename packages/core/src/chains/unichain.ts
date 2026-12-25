import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3, opStack } from "./deployments.ts";

/**
 * Unichain, an OP Stack chain that settles on Ethereum.
 *
 * Given no transport, it is read at a public node: `mainnet.unichain.org`.
 */
export const unichain: Chain.OpStack = Chain.make({
  id: 130,
  name: "Unichain",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpc: { http: ["https://mainnet.unichain.org/"] },
  explorers: [{ name: "Uniscan", url: "https://uniscan.xyz" }],
  blockTime: Duration.seconds(1),
  contracts: { multicall3: multicall3(0n) },
  sourceId: 1,
  opStack: opStack({
    portal: "0x0bd48f6b86a26d3a217d0fa6ffe2b491b956a7a2",
    l1StandardBridge: "0x81014f44b0a345033bb2b3b21c7a1a308b35feea",
  }),
});
