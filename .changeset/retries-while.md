---
"@ethect/core": patch
---

**`Transport.Retries` takes `{ while, schedule }`**, the words of `Effect.retry`. This breaks a program that gives `when`: only the name changes. An old `when` no longer compiles, and the error says the new word. In plain JavaScript nothing tells: it is ignored, and the default applies.

```ts
Effect.provideService(Transport.Retries, { when: () => false }); // before
Effect.provideService(Transport.Retries, { while: () => false }); // after
```
