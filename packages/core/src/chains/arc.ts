import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/**
 * Arc. Gas is paid in USDC, which has 18 decimals there and 6 as an ERC-20. Multicall3 is there
 * from its first block.
 *
 * Given no transport, it is read at a public node: `rpc.mainnet.arc.io`.
 */
export const arc: Chain.Chain = Chain.make({
  id: 5042,
  name: "Arc",
  nativeCurrency: { name: "USDC", symbol: "USDC", decimals: 18 },
  rpc: { http: ["https://rpc.mainnet.arc.io"], webSocket: ["wss://rpc.mainnet.arc.io"] },
  explorers: [{ name: "Arc Explorer", url: "https://explorer.arc.io" }],
  blockTime: Duration.millis(500),
  contracts: { multicall3: multicall3(0n) },
});
