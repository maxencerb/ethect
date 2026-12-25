---
"@ethect/core": minor
---

**`Siwe.Signed` is the type and the schema.** `Siwe.signedSchema` is gone.

```ts
// before
Schema.decodeUnknownEffect(Siwe.signedSchema)(body);
// after
Schema.decodeUnknownEffect(Siwe.Signed)(body);
```
