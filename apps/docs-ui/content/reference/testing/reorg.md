---
title: AnvilNode.reorg
description: Replaces the last blocks of an anvil chain by empty ones, as a reorg does. What they held is gone, neither mined nor pending.
---

Replaces the last blocks of an anvil chain by empty ones, as a reorg does. What they held is
gone, neither mined nor pending.

## Usage

```ts {10}
import { Effect } from "effect";
import { type Address, Tx } from "@ethect/core";
import { Eth } from "@ethect/core/rpc";
import { AnvilNode } from "@ethect/core/testing";

/** A payment, then a reorg that takes it back. Gives what the node says of it afterwards. */
const takenBack = (to: Address.Address) =>
  Effect.gen(function* () {
    const receipt = yield* Tx.send({ to, value: 1n });
    yield* AnvilNode.reorg(1); // the last block is replaced by an empty one
    return yield* Eth.getTransactionReceipt(receipt.transactionHash); // null
  });
```

It acts on the node of the [`Transport`](/reference/transport) in context: an anvil started
with [`AnvilNode.layer`](/reference/testing/anvil-node#layer), or any other. Use it to test
what follows the chain: an [indexer](/guides/indexer), a wait for several confirmations, a
page that shows a value per block.

### A transaction mined again

A transaction that was rolled back is not pending either. Read its bytes before the reorg,
and send them again after it: the same transaction, in another block.

```ts {8,10}
import { Effect } from "effect";
import type { Hash } from "@ethect/core";
import { Eth } from "@ethect/core/rpc";
import { AnvilNode } from "@ethect/core/testing";

const minedAgain = (hash: Hash.Hash) =>
  Effect.gen(function* () {
    const raw = yield* Eth.getRawTransactionByHash(hash);
    yield* AnvilNode.reorg(1);
    return yield* Eth.sendRawTransaction(raw!); // the same hash
  });
```

## Returns

`Effect<void, Transport.Error, Transport>`

Nothing. When it ends, the chain is as long as it was, and its last `depth` blocks are others.

## Parameters

### depth

- **Type:** `number`

How many blocks to replace, counted from the head.

## Behavior

- **The new blocks are empty.** To choose what they hold, use
  [`Anvil.reorg`](/rpc/anvil/reorg), which is one request and takes transactions.
- **The new blocks have other hashes.** From the same parent, time and transactions, anvil
  mines the very same block again. The first new block is one second later than the head
  was, so that an empty block replaced by an empty one is still another block.
- **The heights are the same.** A watcher of [`Block.watch`](/reference/block#what-a-reorg-looks-like)
  gets a block whose parent it was given `depth` blocks ago.
- **What the replaced blocks held is gone.** Its receipt is `null`, and it is not in the pool.
- **It is not one step for the node.** Between the rollback and the new blocks, the chain is
  shorter: do not read it from another fiber meanwhile.
- **A batch of [`TestWallet`](/reference/testing/test-wallet) runs once.** Mined again in
  another block, it does nothing: test a reorg with plain transactions.

## Errors

| Error | When |
| --- | --- |
| [`RpcError`](/reference/errors/rpc-error) | the node refused: more blocks than the chain has, or a node that is not anvil |
| [`TransportError`](/reference/errors/transport-error) | the node could not be reached |

## Under the hood

::Trace

Four requests to the node of the `Transport` in context, in this order.

:::Requests
::Request{to="node" method="eth_getBlockByNumber(&quot;latest&quot;, false)" note="the time of the head"}
::Request{to="node" method="anvil_rollback(depth)" note="the chain, without its last blocks"}
::Request{to="node" method="anvil_setNextBlockTimestamp(that time + 1)" note="one second later than the head was"}
::Request{to="node" method="anvil_mine(depth)" note="as many blocks, empty"}
:::
