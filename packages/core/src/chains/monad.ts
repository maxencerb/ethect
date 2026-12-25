import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/**
 * Monad.
 *
 * Given no transport, it is read at a public node: `rpc.monad.xyz`.
 */
export const monad: Chain.Chain = Chain.make({
  id: 143,
  name: "Monad",
  nativeCurrency: { name: "Monad", symbol: "MON", decimals: 18 },
  rpc: {
    http: ["https://rpc.monad.xyz", "https://rpc1.monad.xyz"],
    webSocket: ["wss://rpc.monad.xyz", "wss://rpc1.monad.xyz"],
  },
  explorers: [{ name: "Monadscan", url: "https://monadscan.com" }],
  blockTime: Duration.millis(300),
  contracts: { multicall3: multicall3(9_248_132n) },
});
