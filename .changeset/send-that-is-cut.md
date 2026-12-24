---
"@ethect/core": patch
---

A send that is cut before the node answered, by an `Effect.timeout` or a race, keeps its nonce when the node has the transaction. On a node that counts without its pool, the next send took that nonce, and one payment replaced the other. With `Signer.Nonces.pipelined`, the empty transaction that fills a nonce could replace it too.

These bytes are never sent again, and the nonce is free once the node does not have the transaction, three seconds after the cut. The next send asks for it: `eth_getTransactionByHash`.

A payment that your program sends at a nonce it chose stays when another send, which had the same nonce, fails. The next send could take that nonce and replace the payment.

`use` of `Signer.Nonces.serial` and `pipelined` runs your `send` once more when the node says "nonce too low". Not any more when the signer sent something at that nonce during that `send`: it may be what was mined, and a second run could pay again. `use` then fails with what the node said. See [A transaction you send yourself](https://ethect.dev/reference/signer/nonces/#a-transaction-you-send-yourself).
