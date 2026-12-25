---
"@ethect/core": patch
---

A user operation that is in a block is no longer called lost because a read failed. When a page was opened again and the bundler had forgotten the operation, `Tx.wait` failed with `TxLost` two minutes later, whatever the chain had.

- `Tx.wait` now looks for the operation in the logs of the entry point, by its hash: in the last 64 blocks, then 1,000, then 10,000. One that ran ends the wait at once.
- The nonce of the operation is used, and the logs do not say by whom yet: the next look is for the same blocks. Before, they were not looked at again.
- It is looked for where its handle says: a page that is connected to another account, or to the same one at another entry point, finds it too.
- When the node does not answer, as with HTTP 429 or "query timeout exceeded", the look is made again at the next block. If that lasts for a minute, the wait fails with a `SignerError` that names the request, as `eth_getLogs`. It is `TxLost` only once the node was heard, or when it does not take the question at all.
- `UserOperation.send` names that request too, in the warning it logs when nobody can say whether an operation is on its way.
