---
"@ethect/core": minor
---

pr: #132

A key no longer gets stuck behind a transaction the node forgot. After a reorg or a drop from the pool, every later one was accepted and never mined. The signer now sends the same bytes again: see [Nonces](https://ethect.dev/guides/nonces/).

**Breaking: a test that takes its chain back tells the signer.** Without it, the signer sends again what the revert took back.

```ts
yield* Anvil.revert(id);
yield* Signer.Nonces.reset(me); // new
```

**Breaking: a send behind a missing nonce fails** with `Signer.Error` `MissingNonce`, a reason whose `nonce` says which. The node accepted it, and it waited for good.

```ts
yield* Tx.submit(call, { fields: { nonce: 1 } }); // nothing is at nonce 0
yield* Tx.submit(call); // before: never mined. After: fails, until nonce 0 is taken
```

**Breaking for a test that lists requests:** a send that asks for its fees or its gas makes one `eth_getTransactionCount` more, also with a `Tx.Broadcast` of your own. With one, two processes that shared a key could take the same nonce.
