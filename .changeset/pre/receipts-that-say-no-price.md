---
"@ethect/core": patch
---

A `maxFee` holds on a node whose receipts say no `effectiveGasPrice`. The calls of a list that go one after the other counted as free there, so each could take the whole maximum. They count at the price that was signed.
