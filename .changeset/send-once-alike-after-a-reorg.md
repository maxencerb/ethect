---
"@ethect/core": patch
---

**`Tx.sendOnce`: a payment is not said to be dropped by one whose block a reorg took.** Two payments alike were signed for one nonce, and the other one was mined: this one fails with `Tx.Dropped`, and its key is free. That rested on the receipt alone. When a node still gave the receipt of a block that the chain has no more, the next call paid a payment that could still be mined.

The block is asked for now, for fifteen seconds. When the chain does not have it, the failure is a `Tx.Lost` and the key stays.
