---
"@ethect/core": minor
---

**Two payments alike under two keys of `Tx.sendOnce` are both paid.** A program with a key of its own signed one, kept it, and was killed before it left. When it started again and sent the other one first, to the same person and of the same amount, that one took the nonce: both keys gave its receipt, and one payment was never made. A smart account had the same fault.

The first one now fails with `Tx.Dropped`, which frees its key: the next call pays it. The fees tell the two apart. When you give none, the last digits of `maxPriorityFeePerGas` and of `maxFeePerGas` come from the key: 65,535 wei more for a unit of gas at the most, and 0.017 gwei more in the cap. `Tx.speedUp` keeps them.

It stays possible with fees of your own, on a chain without a base fee, and in a Safe: [ask first for what was begun](https://ethect.dev/reference/tx/send-once/#two-payments-alike).
