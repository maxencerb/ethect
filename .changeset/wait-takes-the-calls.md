---
"@ethect/core": patch
---

**`Tx.wait(pending, { calls })` says why it reverted as `Tx.send` does.** Give it the calls that were submitted, after a reload too: the failure names the one that reverted, and its `reason` is typed by the errors they declare.

```ts
// before
Tx.wait(pending, { errors: Err.of(calls) });
// after
Tx.wait(pending, { calls });
```

`errors` is still there, for a hash whose call is not at hand. `Tx.wait(hash)` takes both options too, and types the reason with them.
