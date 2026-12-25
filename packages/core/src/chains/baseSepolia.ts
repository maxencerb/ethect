import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3, opStack } from "./deployments.ts";

/**
 * Base Sepolia, the testnet of Base. It settles on Sepolia.
 *
 * Given no transport, it is read at a public node: `sepolia.base.org`.
 */
export const baseSepolia: Chain.OpStack = Chain.make({
  id: 84_532,
  name: "Base Sepolia",
  nativeCurrency: { name: "Sepolia Ether", symbol: "ETH", decimals: 18 },
  rpc: { http: ["https://sepolia.base.org"] },
  explorers: [{ name: "Basescan", url: "https://sepolia.basescan.org" }],
  blockTime: Duration.millis(200),
  contracts: { multicall3: multicall3(1_059_647n) },
  testnet: true,
  sourceId: 11_155_111,
  opStack: opStack({
    portal: "0x49f53e41452c74589e85ca1677426ba426459e85",
    l1StandardBridge: "0xfd0bf71f60660e2f608ed56e1659c450eb113120",
  }),
});
