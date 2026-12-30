import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3, opStack } from "./deployments.ts";

/**
 * MegaETH, an OP Stack chain that settles on Ethereum. A payment uses 60,000 gas there. Its portal
 * is older than version 4: `Deposit` works with it, and `Withdrawal` does not. Its WebSocket is not
 * here: it refuses `eth_blockNumber`. Multicall3 is there from its first block.
 *
 * `Transport.http()` asks `mainnet.megaeth.com`, a public node.
 */
export const megaeth: Chain.OpStack = Chain.make({
  id: 4326,
  name: "MegaETH",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpc: { http: ["https://mainnet.megaeth.com/rpc"] },
  explorers: [{ name: "Blockscout", url: "https://megaeth.blockscout.com" }],
  blockTime: Duration.seconds(1),
  contracts: { multicall3: multicall3(0n) },
  sourceId: 1,
  opStack: opStack({
    portal: "0x7f82f57f0dd546519324392e408b01fcc7d709e8",
    l1StandardBridge: "0x0ca3a2fbc3d770b578223fbb6b062fa875a2ee75",
  }),
});
