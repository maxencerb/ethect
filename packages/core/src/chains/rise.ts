import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3, opStack } from "./deployments.ts";

/**
 * RISE, an OP Stack chain that settles on Ethereum. Multicall3 is there from its first block.
 *
 * `Transport.http()` asks `rpc.risechain.com`, a public node.
 */
export const rise: Chain.OpStack = Chain.make({
  id: 4153,
  name: "RISE",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpc: { http: ["https://rpc.risechain.com"], webSocket: ["wss://rpc.risechain.com/ws"] },
  explorers: [{ name: "Blockscout", url: "https://explorer.risechain.com" }],
  blockTime: Duration.seconds(1),
  contracts: { multicall3: multicall3(0n) },
  sourceId: 1,
  opStack: opStack({
    portal: "0xad92fa18eb74e46db844240623124bf46589db4c",
    l1StandardBridge: "0x553257678dd11a6668a92934aab005e420c6535a",
  }),
});
