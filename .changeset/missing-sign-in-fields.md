---
"@ethect/core": patch
---

From JavaScript, `Siwe.make` and `Siwe.signIn` fail with `Siwe.Malformed` when the fields are missing. `Siwe.verify` refuses a missing or unreadable setting without throwing.
