---
"@ethect/core": minor
---

`@ethect/core/chains` has 23 more chains, under the names viem gives them: `hoodi`, `polygonAmoy`, `bsc`, `bscTestnet`, `avalanche`, `avalancheFuji`, `gnosis`, `linea`, `lineaSepolia`, `scroll`, `mantle`, `celo`, `celoSepolia`, `worldchain`, `ink`, `soneium`, `zora`, `katana`, `berachain`, `sonic`, `monad`, `hyperEvm` and `plasma`.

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
- Every URL, every id and every deployment block was asked of a live node of the chain. `vp run @ethect/core#verify:chains` asks them again.
- The first URL of `bsc` and of `hyperEvm` is not the chain's own: BNB Chain's nodes refuse every `eth_getLogs`, and Hyperliquid's answers a read at a past block with the state of the latest one.
- `polygon` has a block time of 1.5 seconds, as measured, where it said 2: a watcher that polls starts at that pace. `arbitrum` and `arbitrumSepolia` have a `sourceId`, the chain they settle on. Nothing else changes for the chains that were there.
- A program still ships only the chains it imports.
