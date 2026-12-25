---
"@ethect/core": minor
---

**`Safe.propose` says whether the queue had the transaction already.** A program that runs twice tells
the owners once.

```ts
const { queued } = yield* Safe.propose(signed);
if (queued === "Added") yield* tellTheOwners(signed);
```

`queued` is `"Added"`, `"Signed"`, `"Unchanged"`, or `"Unknown"` when an answer of the queue was lost.
The rest is the same `Tx.Handle`.

What breaks: the `put` of a `SafeQueue` of your own answers one of these words, and not nothing.
