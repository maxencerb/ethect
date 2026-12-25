---
"@ethect/core": patch
---

**A failure says a chain by its name.** `The transport rpc.example.com given for Ethereum (chain 1) is on chain 8453`, where it said `given for chain 1`. So do the failures of a URL that is absent or cannot be read, and the list that `Transport.chains` gives when a chain is not in it.

**A chain that is given no URL says whose node it asks**, in the hover of the chain and of `Transport.layer`: `mainnet` alone is read at `ethereum.reth.rs`, which somebody else runs.
