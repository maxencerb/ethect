---
"@ethect/core": minor
---

A local signer sends again what the node forgot. After a reorg or a drop from the pool, the nonce was free again, and every later transaction of the key was accepted and never mined. The signer keeps the signed bytes of what it sent until a wait of the program says that it is over.

| The node has nothing at the nonce of | The signer |
| --- | --- |
| a transaction it sent | sends the same bytes again. After a replacement or a cancellation, those of the last one |
| a transaction it sent, which the node refuses now | fails the send with that `RpcError`, which names the transaction |
| a transaction that ended in a `Tx.Lost` with `"unknownTransaction"` | gives the nonce to the next send: signed again, the two can never both be paid |
| nothing it sent, with something it sent above | fails the send with `Signer.Error` `"MissingNonce"`. `nonce` says which one, and `message` what to do |

- The look is beside the fees and the gas of a send. With both set, a send stays one request, and the look is after it, every ten seconds at most. `Tx.wait` looks too, as often, while a transaction is in no block.
- A send that asks for its fees goes on after what another program sent with the same key. It was refused with "nonce too low" first.
- A missing nonce is a warning in the log, and no failure, below a nonce that is set, and under a strategy of your own.
- `Signer.Nonces.reset(account)` forgets what was sent. It is for a test that takes the chain back: call it after `Anvil.revert` or `Anvil.reset`.
- Nothing is looked at, nor sent to the node, when `Tx.Broadcast` is replaced.
- The empty transaction that `Signer.Nonces.pipelined` fills a hole with has the gas the node measures. It had 21,000, which Arbitrum refuses.

**Breaking.** A test that reverts its chain and goes on with the same local key calls `Signer.Nonces.reset`. Without it the signer sends again what the revert took back.

```ts
// before
yield* Anvil.revert(id);

// after
yield* Anvil.revert(id);
yield* Signer.Nonces.reset(me);
```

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
