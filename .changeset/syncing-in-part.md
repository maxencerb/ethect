---
"@ethect/core": patch
---

**A node that syncs is read, whichever way it says how far it is.** While such a node was syncing, the call or the stream failed with a `CodecError`:

- `Eth.subscribe.syncing` on geth, which pushes `{ syncing: true, status: { CurrentBlock: 5, … } }`: keys and numbers of its own.
- `Eth.syncing` on a Cosmos chain, which does not know its highest block, and on Arbitrum, which gives the block it has reached and no other.

`currentBlock` and `highestBlock` may now be absent, as `startingBlock` was, and at least one of the three is there:

```ts
const status = yield* Eth.syncing();
// before
if (status !== false) yield* Effect.log(`at ${status.currentBlock}`);
// after
if (status !== false) yield* Effect.log(`at ${status.currentBlock ?? "an unknown block"}`);
```

`{ syncing: false }` is read as `false`, so the `syncing` of a pushed object is always `true`.
