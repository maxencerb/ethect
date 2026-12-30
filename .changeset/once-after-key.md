---
"@ethect/core": patch
---

**A wallet can take over a payment that a local key never signed.** `Tx.sendOnce` records that the wallet was asked before it opens the prompt. If the answer is lost, the next call leaves the payment alone.
