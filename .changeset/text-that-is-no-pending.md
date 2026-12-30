---
"@ethect/core": patch
---

`Tx.fromJson` no longer says "none" of a text that it cannot read. A hash alone, a text that was cut or the pending of a later version looked like nothing stored, and a program that waits for what it stored "or else pays" paid again. Nothing stored, `null` or `undefined`, is still none. A text that is there and is no pending, `""` too, is a `Tx.Lost`, with a new reason, `Unreadable`. Its message shows how the text begins, and never all of it.

**Breaking:** `Tx.fromJson` gives an effect.

```ts
const pending = Tx.fromJson(localStorage.getItem("payment")); // before
const pending = yield* Tx.fromJson(localStorage.getItem("payment")); // after
```

`Tx.sendOnce` gives the same reason, `Unreadable` and no longer `Unanswered`, for what it cannot read under its key. As before, nothing is signed and the key stays.
