import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/** The testnet of BNB Smart Chain. The second of BNB Chain's nodes refuses `eth_getLogs`. */
export const bscTestnet: Chain.Chain = Chain.make({
  id: 97,
  name: "BNB Smart Chain Testnet",
  nativeCurrency: { name: "BNB", symbol: "tBNB", decimals: 18 },
  rpc: {
    http: ["https://bsc-prebsc-dataseed.bnbchain.org", "https://bsc-testnet-dataseed.bnbchain.org"],
  },
  explorers: [{ name: "BscScan", url: "https://testnet.bscscan.com" }],
  blockTime: Duration.millis(450),
  contracts: { multicall3: multicall3(17_422_483n) },
  testnet: true,
});
