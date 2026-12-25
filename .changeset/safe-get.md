---
"@ethect/core": minor
---

**`Safe.get(safe, safeTxHash)` gives the transaction of a hash, executed or not.** The queue is asked
first. When it has dropped it, the logs of the Safe say which transaction executed it, and its calldata
has the fields and the signatures.

```ts
const transaction = yield* Safe.get(safe, safeTxHash);
const { _tag } = yield* Safe.status(transaction); // "Executed"
```
