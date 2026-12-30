---
"@ethect/core": patch
---

A `timeout` of `Tx.send` that is over just as a call is in its block says so. At one point between two operations it said that nothing was sent, and `Tx.isUnsent` was `true` of a payment that was made. A list that was cut there gave the call that was in the block as one that never left.
