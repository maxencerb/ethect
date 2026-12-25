---
"@ethect/core": patch
---

A deployment that reverts without data says what to look at, in a `Tx.Reverted` and in a `Revert.Unknown`: `a deployment reverted without data: is it the creation bytecode, and does the constructor take ether?`. The second question is asked only when ether was sent.
