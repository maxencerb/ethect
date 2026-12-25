import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3, opStack } from "./deployments.ts";

/**
 * OP Sepolia, the testnet of OP Mainnet. It settles on Sepolia.
 *
 * Given no transport, it is read at a public node: `sepolia.optimism.io`.
 */
export const optimismSepolia: Chain.OpStack = Chain.make({
  id: 11_155_420,
  name: "OP Sepolia",
  nativeCurrency: { name: "Sepolia Ether", symbol: "ETH", decimals: 18 },
  rpc: { http: ["https://sepolia.optimism.io"] },
  explorers: [{ name: "Blockscout", url: "https://optimism-sepolia.blockscout.com" }],
  blockTime: Duration.seconds(2),
  contracts: { multicall3: multicall3(1_620_204n) },
  testnet: true,
  sourceId: 11_155_111,
  opStack: opStack({
    portal: "0x16fc5058f25648194471939df75cf27a2fdc48bc",
    l1StandardBridge: "0xfbb0621e0b23b5478b630bd55a5f21f67730b0f1",
  }),
});
