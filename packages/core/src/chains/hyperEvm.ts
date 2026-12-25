import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/**
 * HyperEVM, the EVM of Hyperliquid. Hyperliquid's own node is not here: it answers a read at a
 * past block with the state of the latest one, and says nothing. In `ethereum-lists/chains`, the
 * id 999 is also the one of a test network of Wanchain.
 *
 * Given no transport, it is read at a public node: `hyperliquid-rpc.publicnode.com`.
 */
export const hyperEvm: Chain.Chain = Chain.make({
  id: 999,
  name: "HyperEVM",
  nativeCurrency: { name: "HYPE", symbol: "HYPE", decimals: 18 },
  rpc: { http: ["https://hyperliquid-rpc.publicnode.com"] },
  explorers: [{ name: "HyperEVMScan", url: "https://hyperevmscan.io" }],
  blockTime: Duration.seconds(1),
  contracts: { multicall3: multicall3(13_051n) },
});
