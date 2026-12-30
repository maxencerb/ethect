import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/**
 * Ronin, which settles on Ethereum since it became a rollup. Gas is paid in RON, so it is no
 * `Chain.OpStack`: `Deposit` and `Withdrawal` are for a chain that pays in ether. Its node takes
 * 100 blocks in one `eth_getLogs`.
 *
 * `Transport.http()` asks `api.roninchain.com`, a public node.
 */
export const ronin: Chain.Chain = Chain.make({
  id: 2020,
  name: "Ronin",
  nativeCurrency: { name: "RON", symbol: "RON", decimals: 18 },
  rpc: { http: ["https://api.roninchain.com/rpc"] },
  explorers: [{ name: "Ronin Explorer", url: "https://app.roninchain.com" }],
  blockTime: Duration.seconds(2),
  contracts: { multicall3: multicall3(26_023_535n) },
  sourceId: 1,
});
