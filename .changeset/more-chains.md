---
"@ethect/core": minor
---

`@ethect/core/chains` has 26 more chains, under the names viem gives them: `hoodi`, `polygonAmoy`, `bsc`, `bscTestnet`, `avalanche`, `avalancheFuji`, `gnosis`, `linea`, `lineaSepolia`, `scroll`, `mantle`, `celo`, `celoSepolia`, `worldchain`, `ink`, `soneium`, `zora`, `katana`, `berachain`, `sonic`, `monad`, `hyperEvm`, `plasma`, `robinhood`, `arc` and `stable`.

```ts
import { Transport } from "@ethect/core";
import { gnosis, linea, mainnet } from "@ethect/core/chains";

const Chains = Transport.chains([
  mainnet,
  linea.pipe(Transport.http("https://linea.example")),
  // no transport: the first public URL of the chain
  gnosis,
]);
```

- Each has its name, its currency, public URLs that need no key, its explorer, its block time and Multicall3 with the block it was deployed in, block 0 on the chains that started with it. A rollup names the chain it settles on.
- Every URL, every id, every block time and every deployment block was asked of a live node of the chain. `vp run @ethect/core#verify:chains` asks them again.
- The first URL is not the chain's own on `bsc`, `bscTestnet`, `avalanche`, `avalancheFuji`, `polygonAmoy`, `celoSepolia` and `hyperEvm`. BNB Chain's nodes refuse every `eth_getLogs`, Avalanche's take 100 blocks of logs in a request, and Hyperliquid's answers a read at a past block with the state of the latest one: it is not in `rpc` at all. Polygon has no public node of its own that answers for Amoy.
- Some public nodes keep little history: the first URL of `bsc` keeps about 75 minutes. The page of the chains says what each one refuses. For past events or past state, give the chain a node of your own.
- `polygon` has a block time of 1.5 seconds, as measured, where it said 2: a watcher that polls starts at that pace. `arbitrum` and `arbitrumSepolia` have a `sourceId`, the chain they settle on. Nothing else changes for the chains that were there.
- A program still ships only the chains it imports.
