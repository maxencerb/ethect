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

`NotFound` says that the Safe did not execute it: each nonce it used left a log, and none has the hash.
When the node does not have all these logs, the reason is `LogsMissing`, with how many `executions` it
lacks. Do not propose the payment again before you asked a node that keeps them.
