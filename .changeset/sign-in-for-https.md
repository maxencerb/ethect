---
"@ethect/core": minor
---

**`Siwe.verify` expects a message for `https`.** One that says `http` was accepted by a server that said nothing of the scheme. It is now refused with `Scheme`. A message that names no scheme is for `https`, as before.

```ts
// A page on http, whose message has `scheme: "http"`:
// before
Siwe.verify(signed, { domain: "localhost:3000" });
// after
Siwe.verify(signed, { domain: "localhost:3000", scheme: "http" });
```
