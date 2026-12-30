import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/**
 * Kaia, which was Klaytn: the id is the same.
 *
 * `Transport.http()` asks `public-en.node.kaia.io`, a public node.
 */
export const kaia: Chain.Chain = Chain.make({
  id: 8217,
  name: "Kaia",
  nativeCurrency: { name: "Kaia", symbol: "KAIA", decimals: 18 },
  rpc: { http: ["https://public-en.node.kaia.io"], webSocket: ["wss://public-en.node.kaia.io/ws"] },
  explorers: [{ name: "KaiaScan", url: "https://kaiascan.io" }],
  blockTime: Duration.seconds(1),
  contracts: { multicall3: multicall3(96_002_415n) },
});
