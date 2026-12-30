import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/**
 * Injective, through its EVM. Its node takes no state override: what needs one, such as a read
 * before Multicall3 was there, fails. No account delegates there (EIP-7702).
 *
 * `Transport.http()` asks `sentry.evm-rpc.injective.network`, a public node.
 */
export const injective: Chain.Chain = Chain.make({
  id: 1776,
  name: "Injective",
  nativeCurrency: { name: "Injective", symbol: "INJ", decimals: 18 },
  rpc: {
    http: ["https://sentry.evm-rpc.injective.network"],
    webSocket: ["wss://sentry.evm-ws.injective.network"],
  },
  explorers: [{ name: "Injective Explorer", url: "https://blockscout.injective.network" }],
  blockTime: Duration.millis(600),
  contracts: { multicall3: multicall3(127_255_206n) },
});
