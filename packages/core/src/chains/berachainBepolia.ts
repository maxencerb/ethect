import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/**
 * Berachain Bepolia, the testnet of Berachain. Multicall3 is there from its first block.
 *
 * `Transport.http()` asks `bepolia.rpc.berachain.com`, a public node.
 */
export const berachainBepolia: Chain.Chain = Chain.make({
  id: 80_069,
  name: "Berachain Bepolia",
  nativeCurrency: { name: "BERA Token", symbol: "BERA", decimals: 18 },
  rpc: {
    http: ["https://bepolia.rpc.berachain.com"],
    webSocket: ["wss://bepolia.rpc.berachain.com"],
  },
  explorers: [{ name: "Berascan", url: "https://testnet.berascan.com" }],
  blockTime: Duration.seconds(2),
  contracts: { multicall3: multicall3(0n) },
  testnet: true,
});
