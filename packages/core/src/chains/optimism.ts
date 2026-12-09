import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/** OP Mainnet, an OP Stack chain that settles on Ethereum. */
export const optimism: Chain.Chain = Chain.make({
  id: 10,
  name: "OP Mainnet",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpc: { http: ["https://mainnet.optimism.io"] },
  explorers: [{ name: "Optimism Explorer", url: "https://optimistic.etherscan.io" }],
  blockTime: Duration.seconds(2),
  contracts: { multicall3: multicall3(4_286_263n) },
  sourceId: 1,
});
