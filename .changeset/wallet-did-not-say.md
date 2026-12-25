---
"@ethect/core": patch
---

**`TxLost` says one thing when a wallet did not answer.** Its message was three sentences in a row: the wallet could not send the transaction, and may have it. It is now "The wallet did not say whether it sent this: look at its activity before you try again". What the wallet answered is in `cause`, whose message no longer says that nothing was sent.
