---
"@ethect/core": patch
---

`Tx.wait` no longer takes a receipt of a fork that the chain left for a success. Behind one URL, a
node that lags can give a receipt whose block is under the head and is not in the chain. With
`confirmations: 3`, the wait ended there and said that the payment was made. It now asks for that
block by its number, once, and goes on when the chain has another one. A transaction that is read
under the head costs one request more.

A reorg between two answers did the same: the wait asked at once for the receipt's block and for how
far the chain is, and counted the blocks of the new chain on a block that was gone. It now asks how
far the chain is first, then whether that chain has the block. Nothing changes for one confirmation.
