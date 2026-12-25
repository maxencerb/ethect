---
"@ethect/core": patch
---

**A Safe that has not the ether for a payment says so.** `Safe.execute` and `Safe.signer` failed with `TxReverted` and `GS013`, the word of the contract for any failure. They now fail with `Signer.Error` `InsufficientFunds`: "The Safe 0x… holds 3.5 ether, and this transaction sends 4 ether".
