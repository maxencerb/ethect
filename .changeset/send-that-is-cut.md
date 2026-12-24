---
"@ethect/core": patch
---

A send that is cut once its bytes left, by an `Effect.timeout` or a race, keeps its nonce when the node has the transaction. On a node that counts without its pool, the next send took that nonce, and one payment replaced the other. With `Signer.Nonces.pipelined`, the empty transaction that fills a nonce could replace it too.

The next send now asks the node for what was cut, beside the count of the account: one `eth_getTransactionByHash`. When the node does not have it, the nonce is given back, and it is not sent again. A program that cuts nothing asks nothing more.
