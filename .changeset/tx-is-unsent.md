---
"@ethect/core": minor
---

**`Tx.isUnsent(error)` says that a send may be made again.** It is `true` when a failure of `Tx.send`, `Tx.submit` or `Tx.sendOnce` says that nothing was sent and that nobody holds it. It is `false` when something went out, or when nobody can say.

```ts
Tx.send(call).pipe(
  Effect.retry({
    while: (error) => Tx.isUnsent(error) && Transport.isTransient(error),
    times: 3,
  }),
);
```

A revert found before anything was sent is `true`, and one in a block is `false`, where `Tx.isOutcome` is `true` for both. A failure of `Tx.wait` is never `true`.

`Transport.isTransient` takes any failure now, and is `false` for one that is no `Transport.Error`.
