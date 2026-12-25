import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/**
 * Robinhood Chain, a rollup that settles on Ethereum. Multicall3 is there from its first block.
 *
 * Given no transport, it is read at a public node: `rpc.mainnet.chain.robinhood.com`.
 */
export const robinhood: Chain.Chain = Chain.make({
  id: 4663,
  name: "Robinhood Chain",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpc: {
    http: ["https://rpc.mainnet.chain.robinhood.com"],
    webSocket: ["wss://robinhood-rpc.publicnode.com"],
  },
  explorers: [{ name: "Blockscout", url: "https://robinhoodchain.blockscout.com" }],
  blockTime: Duration.millis(100),
  contracts: { multicall3: multicall3(0n) },
  sourceId: 1,
});
