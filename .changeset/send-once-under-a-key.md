---
"@ethect/core": patch
---

**`Tx.sendOnce(calls, { key })` sends once under a key of a `KeyValueStore`.** A double click, a reload or a crash asks for no second signature: what was sent under the key is waited for, and gives the same receipt. When the page closed while the wallet was asking, nobody knows whether it was sent, and the next call is a `TxLost` that says so. A person looks in their wallet, and `store.remove(key)` lets them send again.
