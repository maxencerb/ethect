---
"@ethect/core": minor
---

Several calls under one key of [`Tx.sendOnce`](https://ethect.dev/reference/tx/send-once/#several-payments) are one transaction, or are not sent. A private key makes a transaction of each call, and only the last one was kept. When it reverted, the next `Tx.sendOnce` freed the key, and the one after it made the earlier payments again.

**Breaking:** with a signer that does not run calls as one, a list fails with a `Tx.Unsupported` `Atomic`, and nothing is signed. Give each payment its own key:

```ts
Tx.sendOnce(payments, { key: "march" }); // before
Effect.forEach(payments, (call, at) => Tx.sendOnce(call, { key: `march-${at}` })); // after
```

A wallet that batches, a smart account, a Safe and a key with `Delegation.batching` take a list as before.

A list that an earlier version began under one key may be paid in part: look at the chain before you give its calls new keys.
