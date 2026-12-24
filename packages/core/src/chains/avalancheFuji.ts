import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/** Avalanche Fuji, the testnet of Avalanche. */
export const avalancheFuji: Chain.Chain = Chain.make({
  id: 43_113,
  name: "Avalanche Fuji",
  nativeCurrency: { name: "Avalanche", symbol: "AVAX", decimals: 18 },
  rpc: {
    http: ["https://api.avax-test.network/ext/bc/C/rpc"],
    webSocket: ["wss://api.avax-test.network/ext/bc/C/ws"],
  },
  explorers: [{ name: "SnowTrace", url: "https://testnet.snowtrace.io" }],
  blockTime: Duration.millis(1500),
  contracts: { multicall3: multicall3(7_096_959n) },
  testnet: true,
});
