---
"@ethect/core": patch
---

`Safe.status` and `Tx.wait` say what a transaction of a Safe did itself. When one was sent as its own approval, its nonce moved before it was in a block, and one of its calls executed another transaction of the same Safe, they said what became of that other one.
