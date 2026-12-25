---
"@ethect/core": patch
---

**`Tx.sendOnce` finds a payment of a Safe or of a smart account when the program stopped as it left.** What these name before it leaves, the transaction of the Safe or the operation, is kept under the key by then, as the id of a wallet's batch was. After a crash, a reload or an interruption, the next call with the key waits for it, and gives its receipts. Before, it failed with a `Tx.Lost` that knew nothing of the payment. Whoever then called `Tx.forget` could have a Safe of several owners execute it twice.

A single call from a contract account, which its wallet takes as a batch, is kept with its id too.
