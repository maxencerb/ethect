---
"@ethect/core": minor
---

**`Safe.propose` says whether the queue had the transaction already.** A program that runs again does not
tell the owners again.

```ts
const { queued } = yield* Safe.propose(signed);
if (queued !== "Unchanged") yield* tellTheOwners(signed);
```

`queued` is `"Added"`, `"Signed"`, `"Unchanged"`, or `"Unknown"` when an answer of the queue was lost. Tell
the owners on each but `"Unchanged"`: the run after one that got `"Unknown"` may get `"Unchanged"`.
The rest is the same `Tx.Handle`.

What breaks: the `put` of a `SafeQueue` of your own answers one of these words, and not nothing.
