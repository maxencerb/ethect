---
"@ethect/core": patch
---

A `Tx.wait` that you cut short and begin again now ends once the chain shows for good that your transaction is over. A loop of waits of eight seconds never did, when another transaction had taken the nonce: each wait counted its 10 seconds from zero.

- When the nonce was taken in a block that is final, the first look says `TxDropped`, `TxLost` or the receipt of the same call. On Ethereum, that is some fifteen minutes after. It costs one more request, and only when the nonce is taken as the wait begins.
- The same for a smart account or a Safe that names the transaction that took the place of your calls: it is asked once.
- A node that has no final block, or no longer has its state, proves nothing at the first look. The wait looks again for 10 seconds, as before.
- The two minutes before a transaction nobody has is `TxLost` still start over: no block proves that it is gone. See [a wait that is begun again](https://ethect.dev/reference/tx/wait/#a-wait-that-is-begun-again).
