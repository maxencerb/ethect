import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/**
 * Celo, which settles on Ethereum since it became a rollup. Gas is paid in CELO. The WebSocket is
 * not the one of Celo, which closes after 30 seconds.
 *
 * Given no transport, it is read at a public node: `forno.celo.org`.
 */
export const celo: Chain.Chain = Chain.make({
  id: 42_220,
  name: "Celo",
  nativeCurrency: { name: "CELO", symbol: "CELO", decimals: 18 },
  rpc: { http: ["https://forno.celo.org"], webSocket: ["wss://celo-rpc.publicnode.com"] },
  explorers: [{ name: "Celoscan", url: "https://celoscan.io" }],
  blockTime: Duration.seconds(1),
  contracts: { multicall3: multicall3(13_112_599n) },
  sourceId: 1,
});
