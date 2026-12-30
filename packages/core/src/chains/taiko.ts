import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/**
 * Taiko, a rollup that settles on Ethereum. The WebSocket is not the one of Taiko, which does not
 * open.
 *
 * `Transport.http()` asks `rpc.mainnet.taiko.xyz`, a public node.
 */
export const taiko: Chain.Chain = Chain.make({
  id: 167_000,
  name: "Taiko Mainnet",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpc: { http: ["https://rpc.mainnet.taiko.xyz"], webSocket: ["wss://taiko-rpc.publicnode.com"] },
  explorers: [{ name: "Taikoscan", url: "https://taikoscan.io" }],
  blockTime: Duration.seconds(2),
  contracts: { multicall3: multicall3(11_269n) },
  sourceId: 1,
});
