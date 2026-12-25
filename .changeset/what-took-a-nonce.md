---
"@ethect/core": patch
---

**What took a nonce is found in one request, where the node can say it.** When a transaction was sped up, cancelled or replaced, `Tx.wait` searched the block that took its nonce with about ten requests, and a node that no longer had the state of that block left it at `TxLost`. It now asks `eth_getTransactionBySenderAndNonce` first, which reth and Anvil have, and which needs no state. A node without the method costs one request more, and is searched as before.
