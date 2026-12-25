import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3, opStack } from "./deployments.ts";

/**
 * Soneium, an OP Stack chain that settles on Ethereum. Multicall3 is there from its first block.
 *
 * Given no transport, it is read at a public node: `rpc.soneium.org`.
 */
export const soneium: Chain.OpStack = Chain.make({
  id: 1868,
  name: "Soneium",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpc: { http: ["https://rpc.soneium.org"] },
  explorers: [{ name: "Blockscout", url: "https://soneium.blockscout.com" }],
  blockTime: Duration.seconds(2),
  contracts: { multicall3: multicall3(0n) },
  sourceId: 1,
  opStack: opStack({
    portal: "0x88e529a6ccd302c948689cd5156c83d4614fae92",
    l1StandardBridge: "0xeb9bf100225c214efc3e7c651ebbadcf85177607",
  }),
});
