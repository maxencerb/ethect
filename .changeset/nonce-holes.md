---
"@ethect/core": minor
---

A local signer notices when the node forgot one of its transactions, and sends it again. After a reorg or a drop from the pool, the nonce was free again, and every later transaction of the key was accepted and never mined.

| At the nonce the node expects next | The signer |
| --- | --- |
| a transaction it sent | sends the same bytes again and logs a warning. After a replacement or a cancellation, those of the last one |
| nothing it sent, or one the node refuses now | fails the send with `Signer.Error` `"MissingNonce"`. `nonce` says which one, and `message` what to do |

- The look is beside the fees and the gas of a send. With both set, a send stays one request, and the look is after it, every ten seconds at most. `Tx.wait` looks too, after a reorg and while a transaction is in no block.
- A send that asks for its fees goes on after what another program sent with the same key. It was refused with "nonce too low" first.
- `Signer.Nonces.reset(account)` forgets what was sent: the next nonce is the node's count. It is for what a private relay gave up on.
- A nonce that is set above the next one logs a warning when one below it is missing.
- Nothing is looked at, nor sent to the node, when `Tx.Broadcast` is replaced.

**Breaking.** A send behind a missing nonce fails. It was accepted by the node, and waited for good.

```ts
// before: both are accepted, and neither is mined while nothing is at nonce 0
yield* Tx.submit(call, { fields: { nonce: 1 } });
yield* Tx.submit(call);

// after: the second fails with `Signer.Error` "MissingNonce", until nonce 0 is taken
yield* Tx.submit(call, { fields: { nonce: 1 } });
yield* Tx.submit({ to: me }, { fields: { nonce: 0 } });
yield* Tx.submit(call);
```

**Breaking.** The `reason` of a `Signer.Error` can be `"MissingNonce"`: a `switch` or a record over every reason has one more case.

```ts
// before
const texts: Record<Signer.Error["reason"], string> = { Unauthorized: "…" /* … */ };
// after
const texts: Record<Signer.Error["reason"], string> = {
  Unauthorized: "…",
  MissingNonce: "An earlier transaction is missing",
  // …
};
```

**Breaking.** A send that asks for its fees or its gas makes one more request, `eth_getTransactionCount`, in the same round. A test that lists the requests of a send has one more. With every field set nothing changes.
