import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/**
 * Kava, through its EVM. Its blocks have no base fee, so a transaction has a `gasPrice`, and no
 * account delegates there (EIP-7702). Its node has the state of the last twelve minutes, and leaves
 * out a state override and says nothing.
 *
 * `Transport.http()` asks `evm.kava.io`, a public node.
 */
export const kava: Chain.Chain = Chain.make({
  id: 2222,
  name: "Kava EVM",
  nativeCurrency: { name: "Kava", symbol: "KAVA", decimals: 18 },
  rpc: { http: ["https://evm.kava.io"], webSocket: ["wss://wevm.kava.io"] },
  explorers: [{ name: "KavaScan", url: "https://kavascan.com" }],
  blockTime: Duration.millis(5700),
  contracts: { multicall3: multicall3(3_661_165n) },
});
