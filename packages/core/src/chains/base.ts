import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3, opStack } from "./deployments.ts";

/**
 * Base, an OP Stack chain that settles on Ethereum.
 *
 * Given no transport, it is read at a public node: `mainnet.base.org`.
 */
export const base: Chain.OpStack = Chain.make({
  id: 8453,
  name: "Base",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpc: { http: ["https://mainnet.base.org"] },
  explorers: [{ name: "Basescan", url: "https://basescan.org" }],
  blockTime: Duration.millis(200),
  contracts: { multicall3: multicall3(5022n) },
  sourceId: 1,
  opStack: opStack({
    portal: "0x49048044d57e1c92a77f79988d21fa8faf74e97e",
    l1StandardBridge: "0x3154cf16ccdb4c6d922629664174b904d80f2c35",
  }),
});
