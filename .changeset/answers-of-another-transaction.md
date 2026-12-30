---
"@ethect/core": patch
"@ethect/walletconnect": patch
---

What a node answers about another transaction than the one it was asked for is no answer. `Tx.receipt` gives none, and `Tx.wait` goes on: it neither ends with the receipt of another transaction nor says that yours was replaced or lost. The same for what a Safe did, for `Tx.once` and for `Blob.ofTransaction`. A wallet of `@ethect/walletconnect` tells its app that such calls are pending.
