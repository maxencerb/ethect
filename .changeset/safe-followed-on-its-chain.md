---
"@ethect/core": patch
---

The signer of a Safe says nothing of a transaction through a node of another chain. When the user of a wallet moved it to a chain where the same Safe had used that nonce for something else, `Tx.wait` could fail with `Tx.Dropped` for a payment that the owners could still execute. It is asked again while the wallet is elsewhere. When that lasts, the wait fails with a `Signer.Error` whose reason is `ChainMismatch`.
