---
"@ethect/core": patch
---

A node that gives no answer is waited for once. Reads that are too many for one `eth_call` first ask the number of the block. When that question had no answer, each `eth_call` was sent all the same, and waited as long again. They fail at once now, with the failure of the question. A node that only refuses `eth_blockNumber` is read as before.
