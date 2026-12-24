---
"@ethect/core": patch
---

`Withdrawal.toJson`, `Tx.toJson` and `Safe.toJson` never throw, also for a value that holds itself. A negative number, which none of them reads back, is written `-0x5` as in the JSON of a failure, where it was `0x-5`.
