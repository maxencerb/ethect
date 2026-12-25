---
"@ethect/core": minor
---

**`Tx.id(pending)` is what to show of a pending, and to look it up by**: the hash of its transaction, or the id its signer gave, of a batch or of the operation of a smart account.

```ts
// before
pending._tag === "Transactions" ? pending.hashes[0] : pending.id;
// after
Tx.id(pending);
```
