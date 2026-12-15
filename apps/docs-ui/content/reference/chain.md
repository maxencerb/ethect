---
title: Chains (Chain)
description: A chain as plain data. What is true of it whichever node answers, written once, and read by a transport and by a wallet.
---

A chain as plain data: what is true of it whichever node answers. A transport reads it to know
which chain it is given for, and a wallet is offered it by
[`Connection.switchChain`](/reference/connection/switch-chain).

```ts {4-13}
import { Duration } from "effect";
import { Address, Chain } from "@ethect/core";

const base = Chain.make({
  id: 8453,
  name: "Base",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpc: { http: ["https://mainnet.base.org"] },
  explorers: [{ name: "Basescan", url: "https://basescan.org" }],
  blockTime: Duration.millis(200),
  contracts: {
    multicall3: {
      address: Address.makeUnsafe("0xcA11bde05977b3631167028862bE2a173976CA11"),
      blockCreated: 5022n,
    },
  },
});
```

[`@ethect/core/chains`](/reference/chains) has a few chains ready, Base among them. A chain
that is not there is written as above.

| Export | Kind | Description |
| --- | --- | --- |
| [`Chain.make(fields)`](#make) | function | A chain from its fields. |
| [`Chain.Chain`](#fields) | type | A chain alone: the fields below, and `pipe`. |
| [`Chain.Any`](#any) | type | A chain, alone or with a transport: what reads a chain whichever way it is reached is given one. |
| [`Chain.Fields`](#fields) | type | What `Chain.make` is given. |
| [`Chain.Deployment`](#deployment) | type | A contract of a chain: its `address`, and the block it was deployed in. |

## make

- **Type:** `(fields: Chain.Fields) => Chain.Chain`

The fields are kept as they are given. Nothing is asked of any node: a chain that is wrong
shows when a transport is [checked against it](/reference/transport/layer#behavior).

A chain has `pipe`, and that is how it gets a transport:

```ts {5}
import { Transport } from "@ethect/core";
import { base } from "@ethect/core/chains";

// Base, reached at this URL
const connected = base.pipe(Transport.http("https://base.example"));
```

It is still the chain, with every field, so it goes wherever a chain goes:
[`Transport.layer`](/reference/transport/layer), [`Transport.chains`](/reference/transport/chains),
[`Transport.on`](/reference/transport/chains#on) and `Connection.switchChain`.

## Any

- **Type:** `Chain.Any`

A chain, alone or with a transport. The two are told apart by their types:

| Type | Is | `transport` |
| --- | --- | --- |
| `Chain.Chain` | a chain alone: what `Chain.make` gives, and each chain of [`@ethect/core/chains`](/reference/chains) | none, and none can be set |
| [`Transport.Connected`](/reference/transport#types) | a chain piped into a transport | the layer that reaches its node |
| `Chain.Any` | either | not said |

A function of your own that reads the fields of a chain, whichever way it is reached, takes a
`Chain.Any`:

```ts {4}
import { Chain } from "@ethect/core";

/** Where a transaction of the chain is shown. */
const explorer = (chain: Chain.Any, hash: string) =>
  chain.explorers?.[0] && `${chain.explorers[0].url}/tx/${hash}`;
```

A chain with its transport is no `Chain.Chain`. That is what lets a list of both,
`[mainnet, base.pipe(Transport.http(url))]`, say what
[each of its transports needs](/reference/transport/chains#a-list-in-a-variable).

## Fields

| Field | Type | Holds |
| --- | --- | --- |
| `id` | `number` | the chain id (EIP-155) |
| `name` | `string` | what a wallet shows |
| `nativeCurrency` | `{ name, symbol, decimals }` | the currency that pays for gas |
| `rpc` | `{ http, webSocket? }` | public URLs that need no key, as arrays of strings |
| `explorers` (optional) | `ReadonlyArray<{ name, url }>` | its block explorers, the one a wallet opens first |
| `blockTime` (optional) | `Duration` | how often a block comes |
| `contracts` (optional) | `{ multicall3?, ensUniversalResolver? }` | contracts every node of the chain has, each a [`Deployment`](#deployment) |
| `testnet` (optional) | `boolean` | whether what is on it has no value |
| `sourceId` (optional) | `number` | for a chain that settles on another one: the id of that chain |

What reads each field:

| Field | Read by | For |
| --- | --- | --- |
| `id` | [`Transport.layer`](/reference/transport/layer), [`Transport.chains`](/reference/transport/chains) | the node is asked `eth_chainId` once, and refused when it answers another chain |
| `rpc.http` | `Transport.layer`, `Transport.chains` | a chain given without a transport is asked over HTTP at the first URL |
| `rpc.http`, `explorers`, `name`, `nativeCurrency` | [`Connection.switchChain`](/reference/connection/switch-chain) | what a wallet that does not know the chain is offered |
| `blockTime` | [`Block.watch`](/reference/block) | how often a transport that cannot push is asked, before two blocks were seen |
| `contracts.multicall3` | [`Call.all`](/reference/call/all) and every merged read | where reads are merged, and from which block |

The other fields are for your application: nothing in the library reads them.

## Deployment

- **Type:** `{ address: Address.Address, blockCreated: bigint }`

A contract every node of the chain has at the same address, from the same block on.

| Field | Type | Holds |
| --- | --- | --- |
| `address` | [`Address`](/reference/primitives/address) | where the contract is |
| `blockCreated` | `bigint` | the block it was deployed in. Before that block there is no code at the address |

`blockCreated` says from which block the contract is asked. A read at an earlier block does
not ask the address, which would answer nothing: the code of the contract is placed for the
length of the call. For the chains of `@ethect/core/chains`, each block is
[checked against a node](/reference/chains#how-they-are-checked).

A chain with no `multicall3` is taken to have none: its reads are merged with the code of
Multicall3 placed for the length of each call. See
[`Transport.layer`](/reference/transport/layer#what-the-chain-sets).
