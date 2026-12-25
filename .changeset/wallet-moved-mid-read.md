---
"@ethect/core": patch
---

Through a wallet given for no chain (`Eip1193.layer`, `Eip1193.bare`), a read of a function with a rule, as `decimals`, no longer waits for the same read already on its way. After its user moved the wallet to another chain, the new read was given the answer of the chain it had left.
