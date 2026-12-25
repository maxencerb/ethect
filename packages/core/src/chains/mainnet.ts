import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { ensUniversalResolver, multicall3 } from "./deployments.ts";

/**
 * Ethereum.
 *
 * Given no transport, it is read at a public node: `ethereum.reth.rs`.
 */
export const mainnet: Chain.Chain = Chain.make({
  id: 1,
  name: "Ethereum",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpc: { http: ["https://ethereum.reth.rs/rpc"] },
  explorers: [{ name: "Etherscan", url: "https://etherscan.io" }],
  blockTime: Duration.seconds(12),
  contracts: {
    multicall3: multicall3(14_353_601n),
    ensUniversalResolver: ensUniversalResolver(23_085_558n),
  },
});
