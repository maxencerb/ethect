import { Duration } from "effect";
import * as Chain from "../chain/Chain.ts";
import { multicall3 } from "./deployments.ts";

/**
 * Polygon Amoy, the testnet of Polygon. The first URL has all the past, and refuses
 * `eth_simulateV1`: several calls of a private key need the second one, which has the state of the
 * last two minutes.
 *
 * Given no transport, it is read at a public node: `polygon-amoy.gateway.tenderly.co`.
 */
export const polygonAmoy: Chain.Chain = Chain.make({
  id: 80_002,
  name: "Polygon Amoy",
  nativeCurrency: { name: "POL", symbol: "POL", decimals: 18 },
  rpc: {
    http: [
      "https://polygon-amoy.gateway.tenderly.co",
      "https://polygon-amoy-bor-rpc.publicnode.com",
    ],
    webSocket: ["wss://polygon-amoy-bor-rpc.publicnode.com"],
  },
  explorers: [{ name: "PolygonScan", url: "https://amoy.polygonscan.com" }],
  blockTime: Duration.seconds(1),
  contracts: { multicall3: multicall3(3_127_388n) },
  testnet: true,
});
