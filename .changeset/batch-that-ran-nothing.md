---
"@ethect/core": patch
---

A batch of a key whose account lost its code before it was mined is no longer a success. A revoke from another program does that. `Tx.send` and `Tx.wait` fail with `TxReverted`: `undone` says that none of the calls ran, and they can be sent again. No request is added for a batch that ran.
