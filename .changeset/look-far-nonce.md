---
"@ethect/core": patch
---

**A signer with a key no longer slows down, or stops, over what waits.**

- After a payment was sent at a nonce that is far off, such as a time in milliseconds, the next send never ended: it looked at each nonce below that one. It fails with `Signer.Error`, reason `MissingNonce`, as after any gap.
- With thousands of transactions pending on a node that does not count them, a send took a time that grew with their square: more than 15 ms behind 2,000 of them, less than 1 ms now.
