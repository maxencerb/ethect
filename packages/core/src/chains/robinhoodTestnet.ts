import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/**
 * Robinhood Chain Testnet, the testnet of Robinhood Chain. It settles on Sepolia. Its pace follows
 * the traffic, and its node has the state of the last 20 minutes.
 *
 * `Transport.http()` asks `rpc.testnet.chain.robinhood.com`, a public node.
 */
export const robinhoodTestnet: Chain.Chain = Chain.make({
  id: 46_630,
  name: "Robinhood Chain Testnet",
  nativeCurrency: { name: "Sepolia Ether", symbol: "ETH", decimals: 18 },
  rpc: {
    http: ["https://rpc.testnet.chain.robinhood.com"],
    webSocket: ["wss://robinhood-sepolia-rpc.publicnode.com"],
  },
  explorers: [{ name: "Blockscout", url: "https://explorer.testnet.chain.robinhood.com" }],
  blockTime: Duration.millis(250),
  contracts: { multicall3: multicall3(2_065_766n) },
  testnet: true,
  sourceId: 11_155_111,
});
