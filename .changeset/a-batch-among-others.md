---
"@ethect/core": patch
---

A batch that ran nothing, because its account had lost its code, is a `Tx.Reverted` in two more places: when a key that does not batch sent the data of the batch, and when the batch is one of the transactions of a list that was cut. The wait said that it succeeded, though nobody was paid.
