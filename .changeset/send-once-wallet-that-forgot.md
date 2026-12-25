---
"@ethect/core": patch
---

**`Tx.sendOnce` gives the receipts of a paid batch when its wallet forgot it.** Once a batch of a wallet or a payment of a Safe gave its receipts, the hashes of its transactions are kept under the key. The next call with the key gives the same receipts, also when the wallet was installed again, or when another account is connected. Before, it failed with a `Tx.Lost` that said that it may have gone through.
