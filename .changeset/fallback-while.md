---
"@ethect/core": patch
---

**`Transport.fallback` and `Transport.weighted` take `while`**, the word that `Transport.Retries` and `Effect.retry` have. This breaks a program that gives `when`: only the name changes.

```ts
Transport.fallback(nodes, { when: isLate }); // before
Transport.fallback(nodes, { while: isLate }); // after
```

The type `Transport.When` is gone. It was `(error: Transport.Error) => boolean`.
