---
"@ethect/core": patch
---

**`Transport.Retries` takes `{ while, schedule }`**, the words of `Effect.retry`. This breaks a program that gives `when`: only the name changes.

```ts
Effect.provideService(Transport.Retries, { when: () => false }); // before
Effect.provideService(Transport.Retries, { while: () => false }); // after
```
