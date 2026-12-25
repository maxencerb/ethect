---
"@ethect/core": patch
---

**`Tx.sendOnce` that is interrupted before the wallet is asked frees its key.** A page that is left while the first request is on its way, or a component that React mounts twice, showed no prompt: the next call with the key asks the wallet. Before, it failed with a `Tx.Lost` `Unanswered` until `Tx.forget`. Once the wallet was asked, the key stays, as before.
