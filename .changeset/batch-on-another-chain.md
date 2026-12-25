---
"@ethect/core": patch
---

**A batch sent with Coinbase Wallet is found once the page is on another chain.** `Tx.wait` asked the node of the chain the page was on, which does not know a batch of another one, and it ended as `TxLost`. The node of the chain the batch was sent on is asked now. A page that was loaded again asks the node of its chain, then those of the other chains the wallet named, as long as the batch is unknown.
