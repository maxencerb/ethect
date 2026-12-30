import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/**
 * Arc Testnet, the testnet of Arc. Gas is paid in USDC, which has 18 decimals there and 6 as an
 * ERC-20. Multicall3 is there from its first block.
 *
 * `Transport.http()` asks `rpc.testnet.arc.io`, a public node.
 */
export const arcTestnet: Chain.Chain = Chain.make({
  id: 5_042_002,
  name: "Arc Testnet",
  nativeCurrency: { name: "USDC", symbol: "USDC", decimals: 18 },
  rpc: { http: ["https://rpc.testnet.arc.io"], webSocket: ["wss://rpc.testnet.arc.io"] },
  explorers: [{ name: "Arc Explorer", url: "https://explorer.testnet.arc.io" }],
  blockTime: Duration.millis(500),
  contracts: { multicall3: multicall3(0n) },
  testnet: true,
});
