import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/**
 * Berachain. Multicall3 is there from its first block.
 *
 * `Transport.http()` asks `rpc.berachain.com`, a public node.
 */
export const berachain: Chain.Chain = Chain.make({
  id: 80_094,
  name: "Berachain",
  nativeCurrency: { name: "BERA Token", symbol: "BERA", decimals: 18 },
  rpc: { http: ["https://rpc.berachain.com"] },
  explorers: [{ name: "Berascan", url: "https://berascan.com" }],
  blockTime: Duration.seconds(2),
  contracts: { multicall3: multicall3(0n) },
});
