---
"@ethect/core": patch
---

A wallet that refuses a payment because the page changed chain meanwhile is a `Signer.Error` with the reason `ChainMismatch`, in the words of Uniswap Wallet too. Nothing was sent, and `Tx.send` said `TxLost`. The code 4902 to a signature is `UnknownChain`, and was `Unknown`.
