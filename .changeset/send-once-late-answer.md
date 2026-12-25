---
"@ethect/core": patch
---

**`Tx.sendOnce` keeps what a wallet answers after the call is over.** A `timeout`, or a component that is taken away, ends the call while the wallet still shows its prompt. When the person then says yes, and the page is still there, the payment is written under the key: the next call gives its receipts. When they say no, the key is free, and the next call asks again. Before, the answer was lost, and each call failed with a `Tx.Lost` `Unanswered` until `Tx.forget`. What is under the key by then is never touched when `Tx.forget` freed it or another call paid.

Nothing more is asked of the wallet. `Tx.send` is as it was.
