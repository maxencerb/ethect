import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/**
 * Flow, through its EVM.
 *
 * `Transport.http()` asks `mainnet.evm.nodes.onflow.org`, a public node.
 */
export const flowMainnet: Chain.Chain = Chain.make({
  id: 747,
  name: "Flow EVM Mainnet",
  nativeCurrency: { name: "Flow", symbol: "FLOW", decimals: 18 },
  rpc: {
    http: ["https://mainnet.evm.nodes.onflow.org"],
    webSocket: ["wss://mainnet.evm.nodes.onflow.org"],
  },
  explorers: [{ name: "Flowscan", url: "https://evm.flowscan.io" }],
  blockTime: Duration.millis(800),
  contracts: { multicall3: multicall3(968_659n) },
});
