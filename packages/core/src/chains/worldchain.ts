import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3, opStack } from "./deployments.ts";

/**
 * World Chain, an OP Stack chain that settles on Ethereum. Multicall3 is there from its first
 * block.
 *
 * Given no transport, it is read at a public node: `worldchain-mainnet.g.alchemy.com`.
 */
export const worldchain: Chain.OpStack = Chain.make({
  id: 480,
  name: "World Chain",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpc: { http: ["https://worldchain-mainnet.g.alchemy.com/public"] },
  explorers: [{ name: "Worldscan", url: "https://worldscan.org" }],
  blockTime: Duration.seconds(2),
  contracts: { multicall3: multicall3(0n) },
  sourceId: 1,
  opStack: opStack({
    portal: "0xd5ec14a83b7d95be1e2ac12523e2dee12cbeea6c",
    l1StandardBridge: "0x470458c91978d2d929704489ad730dc3e3001113",
  }),
});
