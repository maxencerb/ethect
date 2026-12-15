---
title: AnvilNode.placeMulticall3
description: Puts the code of Multicall3 on an anvil chain, where every chain has it. Reads that are merged are then one plain eth_call, as on a real chain.
---

Puts the code of Multicall3 on an anvil chain, where every chain has it. Reads that are merged
are then one plain `eth_call`, as on a real chain.

## Usage

```ts {10}
import { Effect } from "effect";
import { Address, Call, Erc20 } from "@ethect/core";
import { AnvilNode } from "@ethect/core/testing";

const multicall = Address.makeUnsafe("0xcA11bde05977b3631167028862bE2a173976CA11");

/** In a test: two reads that leave as one request, which a counter of requests can hold. */
const position = (token: Address.Address, user: Address.Address) =>
  Effect.gen(function* () {
    yield* AnvilNode.placeMulticall3();
    return yield* Call.all({
      symbol: { to: token, data: Erc20.symbol() },
      balance: { to: token, data: Erc20.balanceOf(user) },
    }).pipe(Effect.provide(Call.batching({ multicall })));
    // one eth_call, to 0xcA11bde05977b3631167028862bE2a173976CA11
  });
```

A fresh Anvil node has no Multicall3 contract. When the chain configuration lists no
deployment, the reader uses a state override from the start. Without chain information it
tries the usual address first. To test a plain `eth_call` without an override, place the code
and give the reader that address explicitly, as above.

It acts on the node of the [`Transport`](/reference/transport) in context: an anvil started
with [`AnvilNode.layer`](/reference/testing/anvil-node#layer), or any other.

## Returns

`Effect<void, Transport.Error, Transport>`

Nothing. When it ends, the address holds the runtime code of Multicall3.

## Parameters

### at (optional)

- **Type:** [`Address.Address`](/reference/primitives/address)
- **Default:** `0xcA11bde05977b3631167028862bE2a173976CA11`

Where to put the code. Another address is for a program that names its aggregator, with
`multicall` of [`Call.batching`](/reference/call/batching#parameters).

## Behavior

- **It deploys nothing.** The code is written at the address: no transaction, no block, and
  no nonce is used.
- **It lasts as long as the chain.** A node per test starts without it.
- **It is the code the library places by itself.** Multicall3 compiled from its source, the
  same bytes a state override carries on a chain that has none.

## Errors

| Error | When |
| --- | --- |
| [`RpcError`](/reference/errors/rpc-error) | the node refused: one that is not anvil has no `anvil_setCode` |
| [`TransportError`](/reference/errors/transport-error) | the node could not be reached |

## Under the hood

::Trace

One request to the node of the `Transport` in context.

:::Requests
::Request{to="node" method="anvil_setCode(at, the runtime code of Multicall3)"}
:::
