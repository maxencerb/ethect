import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3, opStack } from "./deployments.ts";

/**
 * World Chain Sepolia, the testnet of World Chain. It settles on Sepolia. Multicall3 is there from
 * its first block.
 *
 * `Transport.http()` asks `worldchain-sepolia.g.alchemy.com`, a public node.
 */
export const worldchainSepolia: Chain.OpStack = Chain.make({
  id: 4801,
  name: "World Chain Sepolia",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpc: { http: ["https://worldchain-sepolia.g.alchemy.com/public"] },
  explorers: [{ name: "Worldscan", url: "https://sepolia.worldscan.org" }],
  blockTime: Duration.seconds(2),
  contracts: { multicall3: multicall3(0n) },
  testnet: true,
  sourceId: 11_155_111,
  opStack: opStack({
    portal: "0xff6eba109271fe6d4237eeed4bab1dd9a77dd1a4",
    l1StandardBridge: "0xd7df54b3989855eb66497301a4aaec33dbb3f8de",
  }),
});
