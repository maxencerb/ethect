---
"@ethect/core": minor
---

A `Tx.wait` for a smart account asks the node once for the receipt, and not twice: "done" comes one request earlier. A signer of your own can do the same. It gives the receipts it has read in `receipts`, beside the `hashes` of a `Tx.Handle.Status`:

```ts
const status = { _tag: "included", hashes: [receipt.transactionHash], receipts: [receipt] } as const;
```
