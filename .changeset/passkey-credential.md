---
"@ethect/core": minor
---

**Breaking:** `Passkey.Credential` is the type and the schema of a passkey. `Passkey.credentialSchema` is gone.

```ts
// before
const SignUp = Schema.Struct({ passkey: Passkey.credentialSchema });
// after
const SignUp = Schema.Struct({ passkey: Passkey.Credential });
```
