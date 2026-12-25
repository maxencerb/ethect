import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3, opStack } from "./deployments.ts";

/**
 * OP Mainnet, an OP Stack chain that settles on Ethereum.
 *
 * Given no transport, it is read at a public node: `mainnet.optimism.io`.
 */
export const optimism: Chain.OpStack = Chain.make({
  id: 10,
  name: "OP Mainnet",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpc: { http: ["https://mainnet.optimism.io"] },
  explorers: [{ name: "Optimism Explorer", url: "https://optimistic.etherscan.io" }],
  blockTime: Duration.seconds(2),
  contracts: { multicall3: multicall3(4_286_263n) },
  sourceId: 1,
  opStack: opStack({
    portal: "0xbeb5fc579115071764c7423a4f12edde41f106ed",
    l1StandardBridge: "0x99c9fc46f92e8a1c0dec1b1747d010903e884be1",
  }),
});
