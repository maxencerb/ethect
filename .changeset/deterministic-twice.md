---
"@ethect/core": patch
---

A deterministic deployment that is twice in one list is told as `AlreadyDeployed` whatever the case of its hex. When the salt or the bytecode was in uppercase in one of the two and in lowercase in the other, `Tx.simulate` said that the call reverted without data.
