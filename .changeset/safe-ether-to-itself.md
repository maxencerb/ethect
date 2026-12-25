---
"@ethect/core": patch
---

**A Safe that sends ether to itself in a batch is not said to lack it.** With one ether, a batch of one to itself and one to somebody else runs. When that batch failed for another reason, `Safe.execute` and `Safe.signer` said `Signer.Error` `InsufficientFunds`, "this transaction sends 2 ether", and hid the reason.
