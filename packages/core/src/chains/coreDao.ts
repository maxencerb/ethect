import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/**
 * Core. Its base fee is zero: the tip is all of the fee. Its node has the state of the last six
 * minutes.
 *
 * `Transport.http()` asks `rpc.coredao.org`, a public node.
 */
export const coreDao: Chain.Chain = Chain.make({
  id: 1116,
  name: "Core Dao",
  nativeCurrency: { name: "Core", symbol: "CORE", decimals: 18 },
  rpc: { http: ["https://rpc.coredao.org"], webSocket: ["wss://ws.coredao.org"] },
  explorers: [{ name: "CoreScan", url: "https://scan.coredao.org" }],
  blockTime: Duration.seconds(3),
  contracts: { multicall3: multicall3(6_988_931n) },
});
