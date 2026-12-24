import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/** Ink, an OP Stack chain that settles on Ethereum. Multicall3 is there from its first block. */
export const ink: Chain.Chain = Chain.make({
  id: 57_073,
  name: "Ink",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpc: {
    http: ["https://rpc-gel.inkonchain.com", "https://rpc-qnd.inkonchain.com"],
    webSocket: ["wss://rpc-qnd.inkonchain.com"],
  },
  explorers: [{ name: "Blockscout", url: "https://explorer.inkonchain.com" }],
  blockTime: Duration.seconds(1),
  contracts: { multicall3: multicall3(0n) },
  sourceId: 1,
});
