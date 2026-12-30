import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/**
 * Manta Pacific, a rollup that settles on Ethereum. Its contracts there are older than those
 * `Withdrawal` reads, so it is no `Chain.OpStack`.
 *
 * `Transport.http()` asks `pacific-rpc.manta.network`, a public node.
 */
export const manta: Chain.Chain = Chain.make({
  id: 169,
  name: "Manta Pacific Mainnet",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpc: {
    http: ["https://pacific-rpc.manta.network/http"],
    webSocket: ["wss://pacific-rpc.manta.network/ws"],
  },
  explorers: [{ name: "Manta Explorer", url: "https://pacific-explorer.manta.network" }],
  blockTime: Duration.seconds(10),
  contracts: { multicall3: multicall3(332_890n) },
  sourceId: 1,
});
