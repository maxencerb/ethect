import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/**
 * Rootstock, a sidechain of Bitcoin. Gas is paid in RBTC. Its blocks have no base fee, so a
 * transaction has a `gasPrice`, and no account delegates there (EIP-7702). Its public node refuses
 * `eth_getLogs`: for events, give the chain a node of your own.
 *
 * `Transport.http()` asks `public-node.rsk.co`, a public node.
 */
export const rootstock: Chain.Chain = Chain.make({
  id: 30,
  name: "Rootstock Mainnet",
  nativeCurrency: { name: "Rootstock Bitcoin", symbol: "RBTC", decimals: 18 },
  rpc: { http: ["https://public-node.rsk.co"] },
  explorers: [{ name: "Rootstock Explorer", url: "https://explorer.rootstock.io" }],
  blockTime: Duration.seconds(30),
  contracts: { multicall3: multicall3(4_249_540n) },
});
