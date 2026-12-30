import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/**
 * opBNB, a rollup that settles on BNB Smart Chain. Gas is paid in BNB. Its contracts there are
 * older than those `Withdrawal` reads, so it is no `Chain.OpStack`. Its node has the state of the
 * last half a minute. No account delegates there (EIP-7702).
 *
 * `Transport.http()` asks `opbnb-mainnet-rpc.bnbchain.org`, a public node.
 */
export const opBNB: Chain.Chain = Chain.make({
  id: 204,
  name: "opBNB",
  nativeCurrency: { name: "BNB", symbol: "BNB", decimals: 18 },
  rpc: {
    http: ["https://opbnb-mainnet-rpc.bnbchain.org"],
    webSocket: ["wss://opbnb-rpc.publicnode.com"],
  },
  explorers: [{ name: "opBNBScan", url: "https://opbnbscan.com" }],
  blockTime: Duration.millis(250),
  contracts: { multicall3: multicall3(512_881n) },
  sourceId: 56,
});
