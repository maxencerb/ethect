---
"@ethect/core": patch
---

`Tx.wait` for a smart account, and a bundler's refusal of an operation, look only at logs of its own account and its own entry point. A node that gave the log of another account with the same nonce had the operation told as `Tx.Dropped`, and a program could pay a second time. An event that a node cut short is no longer a defect.
