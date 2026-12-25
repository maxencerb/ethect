---
"@ethect/core": patch
---

**A call of a batch that a server answers twice has the result, whatever comes after it.** With `Transport.http(url, { batch })`, the last answer won: a payment that was taken, and then answered "already known", failed.
