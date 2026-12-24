---
"@ethect/core": minor
---

pr: #129

A program sends from a Safe with the `Tx.submit` it has. `Safe.signer` signs as one of the owners, and leaves the transaction to the others in the queue of Safe{Wallet}.

```ts
const Treasury = Safe.signer(TREASURY).pipe(
  Layer.provide(Signer.privateKey(owner)),
  Layer.provideMerge(SafeQueue.layer({ apiKey })),
);
```

See [Send from a Safe](https://ethect.dev/guides/send-from-a-safe/).
