---
"@ethect/core": patch
---

**`Eth.syncing` reads a node that syncs and does not say how far it is.** Arbitrum counts messages and no block, and a Cosmos chain does not know its highest block: while such a node was syncing, the call failed with a `CodecError`.

`currentBlock` and `highestBlock` may now be absent, as `startingBlock` was:

```ts
const status = yield* Eth.syncing();
// before
if (status !== false) yield* Effect.log(`at ${status.currentBlock}`);
// after
if (status !== false) yield* Effect.log(`at ${status.currentBlock ?? "an unknown block"}`);
```
