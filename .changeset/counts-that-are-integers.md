---
"@ethect/core": patch
---

A block number or an amount of gas that a wallet writes as a JSON number, and that is no integer, is a `CodecError`. It was a defect: `Wallet.getCallsStatus`, and `Tx.wait` of a batch, died of it. The same for the heads of a sync and for what Anvil says of itself.
