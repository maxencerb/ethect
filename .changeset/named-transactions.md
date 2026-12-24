---
"@ethect/core": minor
---

pr: #128

`Tx.wait` of a batch no longer hangs when the wallet does, if the wallet named its transactions, as Uniswap Wallet does: your node is asked too, and the first to know ends the wait. `Tx.Handle` has them as `hashes`. See [`Tx.wait`](https://ethect.dev/reference/tx/wait/).
