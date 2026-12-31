---
"@ethect/core": patch
---

`Safe.sign` says what to do when the owner is a smart account that is not deployed yet: it sends a transaction first, then signs. The failure said that the signature was not the owner's own, with the reason `Signature`. It is a `SafeError`, reason `Contract`, now. For a Safe older than 1.5.0 the message names `approveHash`, as for any owner that is a contract.
