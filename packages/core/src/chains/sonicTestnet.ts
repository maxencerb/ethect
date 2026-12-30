import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/**
 * Sonic Testnet, the testnet of Sonic: the one of the id 14601. The one before it, Blaze (57054),
 * has no node any more. Its pace follows the traffic: the block time is the mean of a week.
 *
 * `Transport.http()` asks `rpc.testnet.soniclabs.com`, a public node.
 */
export const sonicTestnet: Chain.Chain = Chain.make({
  id: 14_601,
  name: "Sonic Testnet",
  nativeCurrency: { name: "Sonic", symbol: "S", decimals: 18 },
  rpc: {
    http: ["https://rpc.testnet.soniclabs.com"],
    webSocket: ["wss://rpc.testnet.soniclabs.com"],
  },
  explorers: [{ name: "SonicScan", url: "https://testnet.sonicscan.org" }],
  blockTime: Duration.millis(4500),
  contracts: { multicall3: multicall3(12_810n) },
  testnet: true,
});
