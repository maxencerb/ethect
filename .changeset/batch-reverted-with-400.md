---
"@ethect/core": patch
---

A batch that a wallet says has failed with a status from 400 to 499 has reverted when the wallet names its transactions, as Uniswap Wallet does. `Tx.wait` reads them on your node and fails with `TxReverted`. It used to fail with `TxLost`. With no transaction named, it still does.
