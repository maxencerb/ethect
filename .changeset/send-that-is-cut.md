---
"@ethect/core": patch
---

A send that is cut once its bytes left, by an `Effect.timeout` or a race, keeps its nonce when the node has the transaction. On a node that counts without its pool, the next send took that nonce, and one payment replaced the other. With `Signer.Nonces.pipelined`, the empty transaction that fills a nonce could replace it too.

After a cut, the next send asks the node for that transaction: one `eth_getTransactionByHash`.
