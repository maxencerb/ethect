import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/**
 * Monad Testnet, the testnet of Monad. Its node has the state of the last two weeks, and takes 100
 * blocks in one `eth_getLogs`.
 *
 * `Transport.http()` asks `testnet-rpc.monad.xyz`, a public node.
 */
export const monadTestnet: Chain.Chain = Chain.make({
  id: 10_143,
  name: "Monad Testnet",
  nativeCurrency: { name: "Testnet MON Token", symbol: "MON", decimals: 18 },
  rpc: { http: ["https://testnet-rpc.monad.xyz"], webSocket: ["wss://testnet-rpc.monad.xyz"] },
  explorers: [{ name: "Monadscan", url: "https://testnet.monadscan.com" }],
  blockTime: Duration.millis(300),
  contracts: { multicall3: multicall3(6083n) },
  testnet: true,
});
