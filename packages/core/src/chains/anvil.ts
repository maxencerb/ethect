import * as Chain from "../chain/Chain.ts";

/**
 * A local anvil, where it listens by default. A fresh one has no contract at all: reads are
 * merged with the code of Multicall3 placed for the length of each call. It is `local`: every
 * anvil has its id, so answers read on one are kept by its transport, never by chain.
 */
export const anvil: Chain.Chain = Chain.make({
  id: 31_337,
  name: "Anvil",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpc: { http: ["http://127.0.0.1:8545"], webSocket: ["ws://127.0.0.1:8545"] },
  local: true,
});
