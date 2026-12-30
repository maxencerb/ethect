import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/**
 * Chiado, the testnet of Gnosis Chain. Gas is paid in a xDAI with no value.
 *
 * `Transport.http()` asks `rpc.chiadochain.net`, a public node.
 */
export const gnosisChiado: Chain.Chain = Chain.make({
  id: 10_200,
  name: "Gnosis Chiado",
  nativeCurrency: { name: "Chiado xDAI", symbol: "XDAI", decimals: 18 },
  rpc: { http: ["https://rpc.chiadochain.net"], webSocket: ["wss://rpc.chiadochain.net/wss"] },
  explorers: [{ name: "Blockscout", url: "https://gnosis-chiado.blockscout.com" }],
  blockTime: Duration.seconds(5),
  contracts: { multicall3: multicall3(4_967_313n) },
  testnet: true,
});
