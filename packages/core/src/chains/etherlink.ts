import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/**
 * Etherlink, a rollup that settles on Tezos. Gas is paid in XTZ. Its pace follows the traffic: the
 * block time is a mean. Its node leaves out a state override and says nothing, and takes 500 blocks
 * in one `eth_getLogs`.
 *
 * `Transport.http()` asks `node.mainnet.etherlink.com`, a public node.
 */
export const etherlink: Chain.Chain = Chain.make({
  id: 42_793,
  name: "Etherlink",
  nativeCurrency: { name: "Tez", symbol: "XTZ", decimals: 18 },
  rpc: {
    http: ["https://node.mainnet.etherlink.com"],
    webSocket: ["wss://node.mainnet.etherlink.com"],
  },
  explorers: [{ name: "Etherlink Explorer", url: "https://explorer.etherlink.com" }],
  blockTime: Duration.millis(1500),
  contracts: { multicall3: multicall3(33_899n) },
});
