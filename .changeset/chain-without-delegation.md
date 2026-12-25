---
"@ethect/core": patch
---

On a chain without EIP-7702, `Tx.send` of several calls with `Delegation.batching` sends them one by one, as it says it does. It used to fail with the error of the node.

- With `batch: "atomic"` it fails with `TxUnsupported` `Atomic`.
- `Delegation.set`, `Delegation.revoke` and `Tx.delegate` fail with `TxUnsupported` `Gas`, and the message says that no account delegates on this chain.
