---
"@ethect/core": patch
---

A payment of a Safe whose owner's wallet did not say whether it sent it is no longer said to be safe to send again. Sending it is the owner's approval, which holds at any nonce of the Safe: approved later, it ran beside the second one, and both were paid.

- `Tx.wait` ends with a `Tx.Lost` that says to look at the Safe and at the wallet first. It is never `Tx.Dropped`, so `Tx.sendOnce` keeps its key.
- When the owner had signed it, for a nonce you gave or for another account that pays, the pending can be waited for. It was refused, also once the payment was made.
