import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/**
 * X Layer, a rollup of OKX that settles on Ethereum. Gas is paid in OKB, so it is no
 * `Chain.OpStack`: `Deposit` and `Withdrawal` are for a chain that pays in ether. Its node takes
 * 100 blocks in one `eth_getLogs`.
 *
 * `Transport.http()` asks `rpc.xlayer.tech`, a public node.
 */
export const xLayer: Chain.Chain = Chain.make({
  id: 196,
  name: "X Layer Mainnet",
  nativeCurrency: { name: "OKB", symbol: "OKB", decimals: 18 },
  rpc: {
    http: ["https://rpc.xlayer.tech", "https://xlayerrpc.okx.com"],
    webSocket: ["wss://ws.xlayer.tech", "wss://xlayerws.okx.com"],
  },
  explorers: [{ name: "OKX Explorer", url: "https://web3.okx.com/explorer/xlayer" }],
  blockTime: Duration.seconds(1),
  contracts: { multicall3: multicall3(47_416n) },
  sourceId: 1,
});
