import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/**
 * Mantle Sepolia, the testnet of Mantle. It settles on Sepolia. Gas is paid in MNT.
 *
 * `Transport.http()` asks `rpc.sepolia.mantle.xyz`, a public node.
 */
export const mantleSepoliaTestnet: Chain.Chain = Chain.make({
  id: 5003,
  name: "Mantle Sepolia Testnet",
  nativeCurrency: { name: "Sepolia Mantle", symbol: "MNT", decimals: 18 },
  rpc: { http: ["https://rpc.sepolia.mantle.xyz"] },
  explorers: [{ name: "Mantlescan", url: "https://sepolia.mantlescan.xyz" }],
  blockTime: Duration.seconds(2),
  contracts: { multicall3: multicall3(4_584_012n) },
  testnet: true,
  sourceId: 11_155_111,
});
