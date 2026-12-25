import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/**
 * Gnosis Chain. Gas is paid in xDAI.
 *
 * Given no transport, it is read at a public node: `rpc.gnosischain.com`.
 */
export const gnosis: Chain.Chain = Chain.make({
  id: 100,
  name: "Gnosis",
  nativeCurrency: { name: "xDAI", symbol: "XDAI", decimals: 18 },
  rpc: { http: ["https://rpc.gnosischain.com"], webSocket: ["wss://rpc.gnosischain.com/wss"] },
  explorers: [{ name: "Gnosisscan", url: "https://gnosisscan.io" }],
  blockTime: Duration.seconds(5),
  contracts: { multicall3: multicall3(21_022_491n) },
});
