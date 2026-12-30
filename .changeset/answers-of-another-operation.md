---
"@ethect/core": patch
---

What a bundler or a node answers about another user operation is no answer about yours. `Tx.wait` for a smart account compares the hash, the account, the nonce and the entry point, and goes on looking. An event that a node cut short no longer says that the calls failed, or that another operation took their place: a program that believed it could pay twice. A bundler that takes an operation and answers with the hash of another one leaves the send in doubt, with a warning in the log.
