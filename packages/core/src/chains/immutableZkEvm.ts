import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/**
 * Immutable zkEVM. Gas is paid in IMX, and a tip under 10 gwei is refused: the one its node
 * suggests is above. No account delegates there (EIP-7702).
 *
 * `Transport.http()` asks `rpc.immutable.com`, a public node.
 */
export const immutableZkEvm: Chain.Chain = Chain.make({
  id: 13_371,
  name: "Immutable zkEVM",
  nativeCurrency: { name: "Immutable Coin", symbol: "IMX", decimals: 18 },
  rpc: { http: ["https://rpc.immutable.com"] },
  explorers: [{ name: "Immutable Explorer", url: "https://explorer.immutable.com" }],
  blockTime: Duration.seconds(2),
  contracts: { multicall3: multicall3(3_680_945n) },
});
