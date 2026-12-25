import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/**
 * Hoodi, a testnet of Ethereum.
 *
 * Given no transport, it is read at a public node: `rpc.hoodi.ethpandaops.io`.
 */
export const hoodi: Chain.Chain = Chain.make({
  id: 560_048,
  name: "Hoodi",
  nativeCurrency: { name: "Hoodi Ether", symbol: "ETH", decimals: 18 },
  rpc: { http: ["https://rpc.hoodi.ethpandaops.io"] },
  explorers: [{ name: "Etherscan", url: "https://hoodi.etherscan.io" }],
  blockTime: Duration.seconds(12),
  contracts: { multicall3: multicall3(2589n) },
  testnet: true,
});
