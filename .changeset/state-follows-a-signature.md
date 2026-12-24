---
"@ethect/core": patch
---

`Connection.get` and `Connection.changes` have the right chain after a signature moved the wallet. When `Connection.switchChain` was followed at once by a signature for the chain before, MetaMask switched back without a `chainChanged`, and the state kept the chain of `switchChain` until the next event.

- `Signer.connected` and `Signing.connected` give the connection the chain the wallet answers with. They already asked for it: no request is added.
- While the state has a chain the wallet answered with, and no event has said it yet, a `chainChanged` for another chain may be late: the wallet is asked `eth_chainId` once, and the state has its answer. With no answer in 3 seconds, the event is believed. Every other event is believed at once, as before.
- What the connection asks when the wallet emits an event is logged like its other requests, with the loggers of the app.
