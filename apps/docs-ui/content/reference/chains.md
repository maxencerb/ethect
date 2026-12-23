---
title: Chain registry (chains)
description: A few chains ready to use, at @ethect/core/chains. Each is plain data, with its public URLs, its block time and where Multicall3 is.
---

A few chains ready to use. Each is a [`Chain`](/reference/chain): plain data, with its public
URLs, its block time and where Multicall3 is.

```ts {4,7,10}
import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { Call, Transport } from "@ethect/core";
import { base } from "@ethect/core/chains";

// Base, at its first public URL
const Public = Transport.layer(base);

// Base, at your node
const Mine = Transport.layer(base.pipe(Transport.http("https://base.example")));

const block = await Call.read(Call.blockNumber).pipe(
  Effect.provide(Mine),
  Effect.provide(FetchHttpClient.layer),
  Effect.runPromise,
);
```

They are an entry point of their own, `@ethect/core/chains`. Each chain is a constant, so a
program ships the chains it imports and no other.

## Chains

| Export | Chain | Id | Block time | Settles on |
| --- | --- | --- | --- | --- |
| `mainnet` | Ethereum | 1 | 12 s | |
| `sepolia` | Sepolia | 11155111 | 12 s | |
| `base` | Base | 8453 | 200 ms | `mainnet` |
| `baseSepolia` | Base Sepolia | 84532 | 200 ms | `sepolia` |
| `optimism` | OP Mainnet | 10 | 2 s | `mainnet` |
| `optimismSepolia` | OP Sepolia | 11155420 | 2 s | `sepolia` |
| `arbitrum` | Arbitrum One | 42161 | 250 ms | |
| `arbitrumSepolia` | Arbitrum Sepolia | 421614 | 250 ms | |
| `polygon` | Polygon | 137 | 2 s | |
| `anvil` | a local anvil | 31337 | | |

Every chain but `anvil` has Multicall3 at `0xcA11bde05977b3631167028862bE2a173976CA11`, with
the block it was deployed in. `mainnet` and `sepolia` also have the ENS universal resolver.

`anvil` is a local node where it listens by default: `http://127.0.0.1:8545`, and
`ws://127.0.0.1:8545`. A fresh one has no contract, so the chain names none.

### A chain that is not here

Write it with [`Chain.make`](/reference/chain#make). It is used the same way.

```ts {4-9}
import { Chain, Transport } from "@ethect/core";

// No `contracts`: reads are merged with the code of Multicall3 placed for each call.
const mine = Chain.make({
  id: 99_999,
  name: "My chain",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpc: { http: ["https://rpc.my-chain.example"] },
});

const Mine = Transport.layer(mine);
```

### Change a field

A chain is plain data: spread it into `Chain.make`.

```ts {5-8}
import { Chain } from "@ethect/core";
import { base } from "@ethect/core/chains";

// Base, with another public URL first
const mine = Chain.make({
  ...base,
  rpc: { http: ["https://base.example", ...base.rpc.http] },
});
```

## What is public

The URLs of `rpc` are public endpoints that need no key. They are rate limited, and they are
what a wallet is offered when it is asked to add the chain. Use them to try something. For an
application, give the chain your own node:
[`base.pipe(Transport.http(url))`](/reference/transport/http).

## How they are checked

The data comes from [viem](https://viem.sh)'s chain definitions, and a test compares the two
at each run. A script then asks a node of each chain:

```sh
vp run @ethect/core#verify:chains
```

::::Requests
:::Phase{when="for each chain"}
::Request{to="other" label="a node of the chain" method="eth_chainId" note="the node is on that chain"}
:::
:::Phase{when="for each contract of the chain"}
::Request{to="other" label="a node of the chain" method="eth_getCode(address, blockCreated - 1)"}
::Case{when="`0x`" note="there was no code one block before"}
::Request{to="other" label="a node of the chain" method="eth_getCode(address, blockCreated)"}
::Case{when="some code" note="the contract was deployed in that block"}
:::
:::Phase{when="for the block time"}
::Request{to="other" label="a node of the chain" method="eth_getBlockByNumber" note="the latest block, and the one a thousand blocks before: the time between two blocks"}
:::
::::

A node that keeps no old state cannot answer `eth_getCode` at an old block. The script then
asks an archive node, and fails when none answers: nothing was proved.

## See also

- [`Chain`](/reference/chain): the fields of a chain, and what reads each.
- [`Transport.layer`](/reference/transport/layer) and
  [`Transport.chains`](/reference/transport/chains): where a chain is given.
- [Several chains](/guides/multi-chain): an application on more than one.
