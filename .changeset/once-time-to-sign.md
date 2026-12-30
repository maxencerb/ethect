---
"@ethect/core": patch
---

**The time limit of `Tx.sendOnce` starts with the first question to the signer.** A signer that never says whether it signs here could keep a payment waiting forever. The call now fails with `Tx.Lost` `TimedOut`. The key has yet to be read and may already hold a payment.
