---
"@ethect/core": patch
---

A `Tx.wait` that you cut short and begin again now ends when the chain already shows that your transaction is over. A loop of waits of eight seconds never did, when another transaction had taken the nonce: each wait counted its 10 seconds from zero.

- When the nonce was taken at least 10 blocks and two minutes ago, the first look says `TxDropped`, `TxLost` or the receipt of the same call. It costs two to six more requests, and only when the nonce is taken as the wait begins.
- The same for a smart account or a Safe that names the transaction that took the place of your calls: it is asked once.
- A node whose last block is more than a minute old proves nothing at the first look. The wait looks a second time, as before.
- The two minutes before a transaction nobody has is `TxLost` still start over: no block proves that it is gone. See [a wait that is begun again](https://ethect.dev/reference/tx/wait/#a-wait-that-is-begun-again).
