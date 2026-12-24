---
"@ethect/core": patch
---

`Connection.get` and `Connection.changes` have the right chain after a signature moved the wallet. When `Connection.switchChain` was followed at once by a signature for the chain before, MetaMask switched back without a `chainChanged`, and the state kept the chain of `switchChain` until the next event.

- `Signer.connected` and `Signing.connected` give the connection the chain the wallet answers with. They already asked for it: no request is added.
- A `chainChanged` that comes late, for a chain the wallet has left, no longer changes the state. When an event contradicts an answer that no event has said yet, the wallet is asked `eth_chainId` once.
