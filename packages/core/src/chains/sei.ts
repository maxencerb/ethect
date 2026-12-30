import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/**
 * Sei, through its EVM. Its node has the blocks and the state of the last weeks.
 *
 * `Transport.http()` asks `evm-rpc.sei-apis.com`, a public node.
 */
export const sei: Chain.Chain = Chain.make({
  id: 1329,
  name: "Sei Network",
  nativeCurrency: { name: "Sei", symbol: "SEI", decimals: 18 },
  rpc: { http: ["https://evm-rpc.sei-apis.com"], webSocket: ["wss://evm-ws.sei-apis.com"] },
  explorers: [{ name: "Seiscan", url: "https://seiscan.io" }],
  blockTime: Duration.millis(470),
  contracts: { multicall3: multicall3(79_351_444n) },
});
