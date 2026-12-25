---
"@ethect/core": patch
---

**`SafeQueue` says that the service may have a transaction that the `HttpClient` posted twice by itself.** With `HttpClient.retryTransient`, the service could take the transaction, its answer be lost, and the second post be refused with HTTP 429. The failure of `Safe.propose` had no `mayHaveIt`: a program that proposed the payment again, at another nonce, put it twice before the owners. The queue now counts the posts, as the transport does: `Safe.propose` gives the handle, and a failure of `put` has `mayHaveIt: true`.
