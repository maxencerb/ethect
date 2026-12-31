---
"@ethect/core": patch
---

An operation of a smart account is said to be dropped only by a node on its own chain. An account has one address on many chains: with a wallet as the node, and its user on another chain, `Tx.wait` failed with `TxDropped` for an operation that could still run, and a program could pay twice. The look now fails with a `ChainMismatch`, and is asked again.
