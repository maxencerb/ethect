---
"@ethect/core": patch
---

A send that is cut before the node answered, by an `Effect.timeout` or a race, keeps its nonce when the node has the transaction. On a node that counts without its pool, the next send took that nonce, and one payment replaced the other. With `Signer.Nonces.pipelined`, the empty transaction that fills a nonce could replace it too.

These bytes are never sent again, and the nonce is free once the node does not have the transaction, three seconds after the cut. The next send asks for it: `eth_getTransactionByHash`.
