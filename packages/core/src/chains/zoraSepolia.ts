import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3, opStack } from "./deployments.ts";

/**
 * Zora Sepolia, the testnet of Zora. It settles on Sepolia.
 *
 * `Transport.http()` asks `sepolia.rpc.zora.energy`, a public node.
 */
export const zoraSepolia: Chain.OpStack = Chain.make({
  id: 999_999_999,
  name: "Zora Sepolia",
  nativeCurrency: { name: "Sepolia Ether", symbol: "ETH", decimals: 18 },
  rpc: { http: ["https://sepolia.rpc.zora.energy"] },
  explorers: [{ name: "Explorer", url: "https://sepolia.explorer.zora.energy" }],
  blockTime: Duration.seconds(2),
  contracts: { multicall3: multicall3(83_160n) },
  testnet: true,
  sourceId: 11_155_111,
  opStack: opStack({
    portal: "0xeffe2c6ca9ab797d418f0d91ea60807713f3536f",
    l1StandardBridge: "0x5376f1d543dcbb5bd416c56c189e4cb7399fcccb",
  }),
});
