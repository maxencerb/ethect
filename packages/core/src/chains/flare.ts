import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/**
 * Flare. Its node has the state of the last two minutes: before that it does not answer at all. No
 * account delegates there (EIP-7702).
 *
 * `Transport.http()` asks `flare-api.flare.network`, a public node.
 */
export const flare: Chain.Chain = Chain.make({
  id: 14,
  name: "Flare Mainnet",
  nativeCurrency: { name: "Flare", symbol: "FLR", decimals: 18 },
  rpc: {
    http: ["https://flare-api.flare.network/ext/C/rpc"],
    webSocket: ["wss://flare-api.flare.network/ext/C/ws"],
  },
  explorers: [{ name: "Flare Explorer", url: "https://flare-explorer.flare.network" }],
  blockTime: Duration.millis(1100),
  contracts: { multicall3: multicall3(3_002_461n) },
});
