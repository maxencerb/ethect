---
"@ethect/core": patch
---

`Tx.wait` no longer takes a receipt of a fork that the chain left for a success. Behind one URL, a
node that lags can give a receipt whose block is under the head and is not in the chain. With
`confirmations: 3`, the wait ended there and said that the payment was made. It now asks for that
block by its number, once, and goes on when the chain has another one. A transaction that is read
under the head costs one request more.
