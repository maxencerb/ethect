import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/**
 * Aurora, an EVM on NEAR. Its blocks have no base fee, so a transaction has a `gasPrice`. Its node
 * answers a call with no `to` with an address: `Signature.verify` fails there for an account that
 * is a contract.
 *
 * `Transport.http()` asks `mainnet.aurora.dev`, a public node.
 */
export const aurora: Chain.Chain = Chain.make({
  id: 1_313_161_554,
  name: "Aurora",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpc: { http: ["https://mainnet.aurora.dev"], webSocket: ["wss://mainnet.aurora.dev"] },
  explorers: [{ name: "Aurora Explorer", url: "https://explorer.aurora.dev" }],
  blockTime: Duration.millis(590),
  contracts: { multicall3: multicall3(62_907_816n) },
});
