import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/**
 * ApeChain, a rollup that settles on Arbitrum One. Gas is paid in APE. Its pace follows the
 * traffic: the block time is a mean.
 *
 * `Transport.http()` asks `rpc.apechain.com`, a public node.
 */
export const apeChain: Chain.Chain = Chain.make({
  id: 33_139,
  name: "ApeChain",
  nativeCurrency: { name: "ApeCoin", symbol: "APE", decimals: 18 },
  rpc: { http: ["https://rpc.apechain.com/http"], webSocket: ["wss://rpc.apechain.com/ws"] },
  explorers: [{ name: "Apescan", url: "https://apescan.io" }],
  blockTime: Duration.millis(800),
  contracts: { multicall3: multicall3(20_889n) },
  sourceId: 42_161,
});
