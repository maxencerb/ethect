---
"@ethect/core": patch
---

A payment of a wallet whose account is a contract is no longer said to be over when its bundler sends it in another transaction. `Tx.sendOnce` freed its key then, and the next call paid again.

- The transaction that the wallet named was replaced by another one: a `Tx.Lost`, `NonceTaken`. It was a `Tx.Dropped`.
- It reverted as a whole, as when another bundler was first: a `Tx.Lost`, `UnknownBatch`. It was a `Tx.Reverted`. So it is of a batch too, whatever its wallet says of it.

Both say to look in the wallet. The key of `Tx.sendOnce` stays until `Tx.forget`.
