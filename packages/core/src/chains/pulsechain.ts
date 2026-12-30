import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/**
 * PulseChain, a chain that started from the state of Ethereum: until block 17,233,000 its blocks
 * are those of Ethereum. The WebSocket is not the one of PulseChain, which does not open.
 *
 * `Transport.http()` asks `rpc.pulsechain.com`, a public node.
 */
export const pulsechain: Chain.Chain = Chain.make({
  id: 369,
  name: "PulseChain",
  nativeCurrency: { name: "Pulse", symbol: "PLS", decimals: 18 },
  rpc: { http: ["https://rpc.pulsechain.com"], webSocket: ["wss://pulsechain-rpc.publicnode.com"] },
  explorers: [{ name: "PulseScan", url: "https://scan.pulsechain.com" }],
  blockTime: Duration.seconds(10),
  contracts: { multicall3: multicall3(14_353_601n) },
});
