---
"@ethect/core": patch
---

Two servers that are asked for one payment at the same time make it once, also when the node refuses the copy of the first one and takes the copy of the second. [`Tx.sendOnce`](https://ethect.dev/reference/tx/send-once/) freed the key at that refusal, and the next call paid again. So it was with the operation of a smart account.

The key stays now, and the next call waits for what the second server sent. The failure of the first one is the same, with `Tx.isUnsent` as `false`.
