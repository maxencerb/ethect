---
"@ethect/core": patch
---

**A payment that the `HttpClient` sent twice by itself is no longer said to be unsent.** With `HttpClient.retryTransient` on the client of a program, the answer to a first try could be lost while the node took the payment, and the second try be refused with HTTP 429. The transport saw the last answer alone: `Tx.send` failed, `Tx.isUnsent` said `true`, and a program that sent again could pay twice. The transport now counts the tries. A send that left more than once and failed is one that the node may have: a signer with a key waits for its hash, and any other call fails with `Unreachable`, whose message says so.
