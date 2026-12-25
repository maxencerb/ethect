---
"@ethect/core": patch
---

A `TestWallet` over a node that sets no code, such as a `MockProvider`, says that a batch needs anvil. It passed on the refusal of the node, which read as a wallet with no batches: `Tx.send` of two calls then sent two transactions.
