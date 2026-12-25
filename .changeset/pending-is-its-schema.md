---
"@ethect/core": minor
---

**`Tx.Pending` is the type and the schema of what a signer answered.** `Tx.pendingSchema` is gone, and its data is typed `Tx.Pending.Encoded`.

```ts
// before
Schema.Struct({ pending: Tx.pendingSchema });
// after
Schema.Struct({ pending: Tx.Pending });
```
