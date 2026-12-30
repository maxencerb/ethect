import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/**
 * Plasma Testnet, the testnet of Plasma. Multicall3 is there from its first block.
 *
 * `Transport.http()` asks `testnet-rpc.plasma.to`, a public node.
 */
export const plasmaTestnet: Chain.Chain = Chain.make({
  id: 9746,
  name: "Plasma Testnet",
  nativeCurrency: { name: "Testnet Plasma", symbol: "XPL", decimals: 18 },
  rpc: { http: ["https://testnet-rpc.plasma.to"], webSocket: ["wss://testnet-rpc.plasma.to"] },
  explorers: [{ name: "PlasmaScan", url: "https://testnet.plasmascan.to" }],
  blockTime: Duration.seconds(1),
  contracts: { multicall3: multicall3(0n) },
  testnet: true,
});
